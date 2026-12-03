"""Papilot's local AI-text detectors, run as a sidecar of the Papilot server.

Speaks JSON lines: one request per stdin line ({"id", "op", ...}), one reply
per stdout line ({"id", "ok", "result" | "error"}). Nothing leaves this
machine except the one-time model download from Hugging Face; weights are
cached in the Hugging Face cache (HF_HOME, or PAPILOT_DETECT_CACHE when set),
never in the repository.

ops:
  info                         which detectors can run here
  score {model, text, sentences}  overall P(AI) and P(AI) per given sentence
  known {words}                which words are spelled right (pyspellchecker + wordfreq)

Models:
  desklib        desklib/ai-text-detector-v1.01 (MIT, DeBERTa-v3-large, 434M)
  superannotate  SuperAnnotate/ai-detector (SAIPL v1.0, RoBERTa-large, 354M)
  fakespot       fakespot-ai/roberta-base-ai-text-detection-v1 (Apache-2.0, RoBERTa-base, 125M)
  fingerprint    a scikit-learn joblib pipeline at PAPILOT_FINGERPRINT_MODEL whose
                 classes are model names (one may be "human"); loading a joblib
                 file runs pickle code, so point it only at an artifact you trust.
                 Custom feature classes the pipeline was pickled with are imported
                 from PAPILOT_FINGERPRINT_DIR (os.pathsep-separated), or else from
                 the model's folder and its parent (model/fingerprint.joblib next
                 to fpfeatures.py). When the pipeline has named steps norm, feats
                 and clf (a linear classifier), the reply also names the features
                 that drive the top class.
"""
import json
import os
import re
import sys

if os.environ.get('PAPILOT_DETECT_CACHE'):
    os.environ.setdefault('HF_HOME', os.environ['PAPILOT_DETECT_CACHE'])
os.environ.setdefault('HF_HUB_DISABLE_TELEMETRY', '1')

MODELS = {
    'desklib': ('desklib/ai-text-detector-v1.01', 'Desklib AI Text Detector v1.01'),
    'superannotate': ('SuperAnnotate/ai-detector', 'SuperAnnotate AI Detector'),
    'fakespot': ('fakespot-ai/roberta-base-ai-text-detection-v1', 'Fakespot RoBERTa AI Text Detection v1'),
}
HUMAN_LABELS = {'human', 'human-written', 'human_written', 'human written', 'humans'}
MAX_TOKENS = 512
_loaded = {}


def _torch_status():
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
        return True, None
    except Exception as error:  # pragma: no cover - environment dependent
        return False, f'pip install torch transformers ({error.__class__.__name__}: {error})'


def fingerprint_path():
    """PAPILOT_FINGERPRINT_MODEL, or ~/.papilot/fingerprint/model/fingerprint.joblib when it exists."""
    path = os.environ.get('PAPILOT_FINGERPRINT_MODEL', '').strip()
    if path:
        return path
    default = os.path.join(os.path.expanduser('~'), '.papilot', 'fingerprint', 'model', 'fingerprint.joblib')
    return default if os.path.isfile(default) else ''


def info():
    ok, reason = _torch_status()
    models = [{'id': key, 'name': name, 'ok': ok, **({'reason': reason} if reason else {}), 'repo': repo} for key, (repo, name) in MODELS.items()]
    path = fingerprint_path()
    fp = {'id': 'fingerprint', 'name': 'Model fingerprint classifier', 'ok': False}
    if not path:
        fp['reason'] = 'Set PAPILOT_FINGERPRINT_MODEL to a scikit-learn joblib pipeline.'
    elif not os.path.isfile(path):
        fp['reason'] = 'PAPILOT_FINGERPRINT_MODEL does not point to a file.'
    else:
        try:
            import joblib  # noqa: F401
            fp['ok'] = True
        except Exception:
            fp['reason'] = 'pip install scikit-learn joblib'
    models.append(fp)
    try:
        import wordfreq  # noqa: F401
        dictionary = True
    except Exception:
        dictionary = False
    return {'python': sys.executable, 'models': models, 'dictionary': dictionary}


def _load(key):
    if key in _loaded:
        return _loaded[key]
    import torch
    from torch import nn
    from transformers import AutoConfig, AutoModel, AutoModelForSequenceClassification, AutoTokenizer, PreTrainedModel
    torch.set_num_threads(int(os.environ.get('PAPILOT_DETECT_THREADS') or max(1, min(8, os.cpu_count() or 1))))
    repo = MODELS[key][0] if key in MODELS else None
    if key == 'desklib':
        class DesklibAIDetectionModel(PreTrainedModel):
            config_class = AutoConfig

            def __init__(self, config):
                super().__init__(config)
                self.model = AutoModel.from_config(config)
                self.classifier = nn.Linear(config.hidden_size, 1)
                self.post_init()

            def forward(self, input_ids, attention_mask=None):
                hidden = self.model(input_ids, attention_mask=attention_mask)[0]
                mask = attention_mask.unsqueeze(-1).expand(hidden.size()).float()
                pooled = (hidden * mask).sum(1) / mask.sum(1).clamp(min=1e-9)
                return self.classifier(pooled)

        tok = AutoTokenizer.from_pretrained(repo)
        model = DesklibAIDetectionModel.from_pretrained(repo).eval()
        run = lambda enc: torch.sigmoid(model(enc['input_ids'], enc['attention_mask'])).squeeze(-1)
    elif key == 'superannotate':
        # The card's RobertaClassifier: RoBERTa-large without pooler, <s> token, one linear logit.
        from huggingface_hub import hf_hub_download
        from safetensors.torch import load_file
        from transformers import RobertaConfig, RobertaModel
        cfg = json.load(open(hf_hub_download(repo, 'config.json'), encoding='utf-8'))

        class RobertaClassifier(nn.Module):
            def __init__(self):
                super().__init__()
                self.roberta = RobertaModel(RobertaConfig.from_pretrained(cfg['pretrain_checkpoint']), add_pooling_layer=False)
                self.dropout = nn.Dropout(cfg.get('classifier_dropout', 0.1))
                self.dense = nn.Linear(self.roberta.config.hidden_size, cfg.get('num_labels', 1))

            def forward(self, input_ids, attention_mask=None):
                x = self.roberta(input_ids, attention_mask=attention_mask)[0][:, 0, :]
                return self.dense(self.dropout(x))

        model = RobertaClassifier()
        state = load_file(hf_hub_download(repo, 'model.safetensors'))
        missing, unexpected = model.load_state_dict(state, strict=False)
        if [k for k in missing if not k.endswith('position_ids')] or unexpected:
            raise RuntimeError(f'SuperAnnotate weights do not match (missing {missing[:3]}, unexpected {unexpected[:3]})')
        model.eval()
        tok = AutoTokenizer.from_pretrained(repo)
        # Trained with label smoothing, so outputs live in [ls/2, 1 - ls/2]; stretch them back to 0..1.
        ls = float(cfg.get('label_smoothing', 0.0))
        run = lambda enc: ((torch.sigmoid(model(enc['input_ids'], enc['attention_mask'])).squeeze(-1) - ls / 2) / (1 - ls)).clamp(0, 1)
    elif key == 'fakespot':
        tok = AutoTokenizer.from_pretrained(repo)
        model = AutoModelForSequenceClassification.from_pretrained(repo).eval()
        labels = {int(i): str(l).lower() for i, l in model.config.id2label.items()}
        ai_index = next((i for i, l in labels.items() if l in ('ai', 'fake', 'generated', 'machine')), 1)
        run = lambda enc: torch.softmax(model(input_ids=enc['input_ids'], attention_mask=enc['attention_mask']).logits, -1)[:, ai_index]
    else:
        raise ValueError(f'unknown model {key}')

    def predict(texts, batch=16):
        out = [0.0] * len(texts)
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        with torch.inference_mode():
            for b in range(0, len(order), batch):
                idx = order[b:b + batch]
                enc = tok([texts[i] for i in idx], truncation=True, max_length=MAX_TOKENS, padding=True, return_tensors='pt')
                probs = run(enc).tolist()
                for i, p in zip(idx, probs if isinstance(probs, list) else [probs]):
                    out[i] = float(p)
        return out

    def count(text):
        return len(tok(text, add_special_tokens=False)['input_ids'])

    _loaded[key] = (predict, count)
    return _loaded[key]


def _chunks(sentences, count, limit=MAX_TOKENS - 16):
    """Consecutive sentences packed into chunks under the model's token limit."""
    chunks, current, size = [], [], 0
    for s in sentences:
        n = count(s)
        if current and size + n > limit:
            chunks.append((' '.join(current), size))
            current, size = [], 0
        current.append(s)
        size += n
    if current:
        chunks.append((' '.join(current), size))
    return chunks


def _windows(sentences, min_words=60):
    """Each sentence centred in a window of its neighbours, grown until it holds
    at least min_words words: detectors misjudge short text (a lone sentence
    reads as AI far too often), so a sentence is judged in context."""
    out = []
    for i in range(len(sentences)):
        lo, hi = i, i + 1
        size = len(sentences[i].split())
        while size < min_words and (lo > 0 or hi < len(sentences)):
            if lo > 0:
                lo -= 1
                size += len(sentences[lo].split())
            if size < min_words and hi < len(sentences):
                size += len(sentences[hi].split())
                hi += 1
        out.append(' '.join(sentences[lo:hi]))
    return out


def _split(text):
    parts = re.split(r'(?<=[.!?])\s+(?=[A-Z0-9"(\[])', text.strip())
    return [p for p in parts if p.strip()]


def score_transformer(key, text, sentences):
    predict, count = _load(key)
    sentences = sentences or _split(text)
    chunks = _chunks(sentences, count)
    chunk_p = predict([c for c, _ in chunks])
    total = sum(n for _, n in chunks) or 1
    overall = sum(p * n for p, (_, n) in zip(chunk_p, chunks)) / total
    per = predict(_windows(sentences))
    return {'overall': overall, 'sentences': [{'text': s, 'ai': p} for s, p in zip(sentences, per)], 'model': MODELS[key][0]}


def _fingerprint_paths(model):
    """Folders that hold the custom feature modules the pipeline was pickled with."""
    listed = [d for d in os.environ.get('PAPILOT_FINGERPRINT_DIR', '').split(os.pathsep) if d.strip()]
    here = os.path.dirname(os.path.abspath(model))
    return listed or [here, os.path.dirname(here)]


def _drivers(pipe, classes, text, top=6):
    """Features that push the document toward its top class (linear classifier only)."""
    steps = getattr(pipe, 'named_steps', {})
    clf, feats = steps.get('clf'), steps.get('feats')
    if clf is None or feats is None or not hasattr(clf, 'coef_') or not hasattr(feats, 'get_feature_names_out'):
        return []
    import numpy as np
    norm = steps.get('norm')
    x = feats.transform(norm.transform([text]) if norm is not None else [text])
    x = x.toarray().ravel() if hasattr(x, 'toarray') else np.asarray(x).ravel()
    k = int(np.argmax(pipe.predict_proba([text])[0]))
    others = [j for j in range(len(classes)) if j != k]
    coef = np.asarray(clf.coef_)
    if coef.shape[0] != len(classes):
        return []
    contrib = x * (coef[k] - coef[others].mean(axis=0))
    names = [str(n).replace('char__', 'char:').replace('word__', 'word:').replace('style__', '') for n in feats.get_feature_names_out()]
    return [{'feature': names[j] + (' (low)' if x[j] < 0 else ''), 'weight': float(contrib[j])} for j in np.argsort(-contrib)[:top] if contrib[j] > 0]


def score_fingerprint(text, sentences):
    if 'fingerprint' not in _loaded:
        import joblib
        model = fingerprint_path()
        for d in reversed(_fingerprint_paths(model)):
            if os.path.isdir(d) and d not in sys.path:
                sys.path.insert(0, d)
        pipe = joblib.load(model)
        classes = [str(c) for c in getattr(pipe, 'classes_', [])]
        if not classes or not hasattr(pipe, 'predict_proba'):
            raise RuntimeError('the fingerprint artifact needs classes_ and predict_proba')
        _loaded['fingerprint'] = (pipe, classes)
    pipe, classes = _loaded['fingerprint']
    human = next((i for i, c in enumerate(classes) if c.strip().lower() in HUMAN_LABELS), None)
    sentences = sentences or _split(text)
    probs = pipe.predict_proba([text] + _windows(sentences))
    doc = [float(x) for x in probs[0]]
    attribution = sorted(({'model': c, 'p': p} for c, p in zip(classes, doc) if human is None or c != classes[human]), key=lambda x: -x['p'])
    try:
        drivers = _drivers(pipe, classes, text)
    except Exception:
        drivers = []
    if human is None:
        return {'overall': None, 'sentences': [], 'attribution': attribution, 'drivers': drivers, 'model': 'fingerprint'}
    per = [{'text': s, 'ai': 1.0 - float(row[human]), 'top': classes[max(range(len(classes)), key=lambda j: row[j])]} for s, row in zip(sentences, probs[1:])]
    return {'overall': 1.0 - doc[human], 'sentences': per, 'attribution': attribution, 'drivers': drivers, 'model': 'fingerprint'}


_speller = []


def known(words):
    """A word counts as spelled right when pyspellchecker knows it or it is common
    (wordfreq Zipf >= 3.5). wordfreq alone lists frequent misspellings such as
    "recieve", so it only vouches for common words."""
    from wordfreq import zipf_frequency
    if not _speller:
        try:
            from spellchecker import SpellChecker
            _speller.append(SpellChecker())
        except Exception:
            _speller.append(None)
    speller = _speller[0]
    unknown = speller.unknown(words) if speller else set(words)
    return [w not in unknown or zipf_frequency(w, 'en') >= (3.5 if speller else 3.0) for w in words]


def handle(msg):
    op = msg.get('op')
    if op == 'info':
        return info()
    if op == 'score':
        key, text = msg.get('model'), str(msg.get('text') or '')
        sentences = [str(s) for s in msg.get('sentences') or []]
        if not text.strip():
            raise ValueError('empty text')
        return score_fingerprint(text, sentences) if key == 'fingerprint' else score_transformer(key, text, sentences)
    if op == 'known':
        return known([str(w) for w in msg.get('words') or []])
    raise ValueError(f'unknown op {op}')


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        try:
            reply = {'id': msg.get('id'), 'ok': True, 'result': handle(msg)}
        except Exception as error:
            reply = {'id': msg.get('id'), 'ok': False, 'error': f'{error.__class__.__name__}: {error}'}
        sys.stdout.write(json.dumps(reply) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    main()

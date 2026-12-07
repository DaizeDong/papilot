# detail polish on a markdown post

## why small details matter

The model reaches 87.3% accuracy, see Table 1. Latency falls from 5-7 ms per token -- which is huge -- and memory is 16GB.
The red curve in Figure 1 is the baseline and the best entry is shown in bold. We trained for 3 epochs and three seeds.
Results improve by 2x over the "naive" router, i.e. the router that picks experts at random...

![latency plot](latency.png)
*Figure 1. latency of each router (lower is better) (one GPU) (batch size 8)*

| model | accuracy | latency |
|---|---|---|
| Baseline | 85.10 | 12.5 |
| AcmeRoute | **84.2** | |
| Oracle | -0.5 | – |

**Table 1.** Results on the synthetic benchmark

- first item without a period
- Second item ends with a period.
- Third item ends with a period.

## 2. A simple model of expert caching

<!-- Each case below is a place where an earlier version corrupted the text. Citation keys, URLs, labels and code
     must survive the glossary; "analyses" is a plural noun; the first sentence of the next paragraph is two
     clauses, not a list; "A" after the section number is the first word. -->

Prior analyses [@deepseek-v3; @acmeroute, p. 3] and the survey by @kv-cache modeled the cache as a queue {#sec:kv-cache}.
The code is at https://example.com/deepseek-v3, `acmeroute --kv-cache` runs it, and \cite{deepseek-v3} and \ref{sec:acmeroute} point to the details [@readme].
Here the Deepseek-v3 router is the reference, and we analyse the latency, memory, and cost of each router.

Colors mark labs, a dashed or dotted line marks the baseline, and Figure 2 shows both. The <span style="color:#1F77B4">blue</span> curve,
the <span class="hl-red">red</span> curve and the \textcolor{red}{red} band appear in Figure 2, with \definecolor{black}{HTML}{000000} set once. Table 2 lists the hit rates.

![cache plot](cache.pdf)
*Figure 2. Cache hit rate of each Mixture-of-Experts (MoE) router for Qwen3 (8B) and DeepSeek-V3 (base).*

<!-- The rows of Table 2 end in trailing spaces after the closing pipe. -->

| Router | Hit Rate | Notes |   
|---|---|---|   
| LRU | 0.61 | n/a |   
| AcmeRoute | 0.74 | n/a |   

**Table 2.** Hit rate per router, see Figure 2.

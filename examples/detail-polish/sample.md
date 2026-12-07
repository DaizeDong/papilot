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

# Eviction in a Toy Key-Value Store

## Abstract

We study how three eviction policies behave in a toy key-value store that serves a synthetic workload. It is shown that a frequency-aware policy keeps more hot keys in a small cache and that the gain shrinks as the cache grows.

## 1 Introduction

Caches are small and workloads are skewed. When the cache is full, the store must evict a key, and the choice of key decides how often later reads miss. Recency-based policies such as LRU are simple and are used widely, but they forget a key that was popular a moment ago.

In this note we compare LRU, LFU and a hybrid policy on one workload. The hybrid keeps a short recency window and a frequency count for every key.

## 2 Setup

The store holds 10,000 keys. The workload draws keys from a Zipf distribution with exponent 1.1 and issues 1,000,000 reads. Cache sizes range from 1% to 20% of the key space.

**Figure 1.** Hit rate by cache size.

## 3 Results

The hybrid policy achieves a significantly higher hit rate than LRU at small cache sizes. At 1% of the key space it reaches 41% against 33% for LRU. At 20% the three policies are within two points of each other.

LFU does well at first but degrades when the popular keys change halfway through the run, since old counts keep stale keys in the cache.

## 4 Conclusion

A frequency-aware policy is worth its bookkeeping only when the cache is small relative to the hot set.

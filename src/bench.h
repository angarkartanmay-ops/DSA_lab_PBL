#ifndef BENCH_H
#define BENCH_H

#include <stdio.h>

#define BENCH_PREFIX_QUERIES 2000

typedef struct {
    int n;
    int avl_height, bst_height;
    double avl_ms, bst_ms;        /* n inserts in sorted order + n lookups */
    double trie_ms, scan_ms;      /* BENCH_PREFIX_QUERIES prefix searches over n titles */
    long trie_hits, scan_hits;    /* must be equal */
    long trie_sum, scan_sum;      /* of the matching title numbers: must be equal too */
} bench_row;

int bench_run(int n, bench_row *out);
void bench_print(FILE *fp, int max_n);
double now_ms(void);

extern const int bench_sizes[];
extern const int bench_nsizes;

#endif

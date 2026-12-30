#ifndef SORT_H
#define SORT_H

#include <stdint.h>

/* Negative, zero or positive, like strcmp. */
typedef int (*sort_cmp)(const void *ctx, int a, int b);

/* Bottom-up merge sort of indices: O(n log n) and stable, so sorting by one
 * key keeps the order of an earlier sort for equal items. -1 on OOM. */
int merge_sort(int *v, int n, sort_cmp cmp, const void *ctx);

/* Fisher-Yates: every order is equally likely, and the same seed always gives
 * the same order, so a draw can be repeated and checked. */
void shuffle(int *v, int n, uint32_t seed);

#endif

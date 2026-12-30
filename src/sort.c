#include "sort.h"

#include <stdlib.h>
#include <string.h>

int merge_sort(int *v, int n, sort_cmp cmp, const void *ctx)
{
    if (n < 2)
        return 0;
    int *tmp = malloc((size_t)n * sizeof *tmp);
    if (!tmp)
        return -1;
    int *from = v, *to = tmp;
    for (int width = 1; width < n; width = width > n / 2 ? n : width * 2) {
        for (int lo = 0; lo < n;) {
            int mid = n - lo > width ? lo + width : n;
            int hi = n - mid > width ? mid + width : n;
            for (int i = lo, j = mid, k = lo; k < hi; k++)
                to[k] = j >= hi || (i < mid && cmp(ctx, from[i], from[j]) <= 0) ? from[i++] : from[j++];
            lo = hi;
        }
        int *swap = from;
        from = to;
        to = swap;
    }
    if (from != v)
        memcpy(v, from, (size_t)n * sizeof *v);
    free(tmp);
    return 0;
}

/* splitmix64 */
static uint32_t next(uint64_t *state)
{
    uint64_t z = *state += 0x9E3779B97F4A7C15u;
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (uint32_t)((z ^ (z >> 31)) >> 32);
}

void shuffle(int *v, int n, uint32_t seed)
{
    uint64_t state = seed;
    for (int i = n - 1; i > 0; i--) {
        uint32_t range = (uint32_t)i + 1, x, limit = UINT32_MAX - UINT32_MAX % range;
        do
            x = next(&state);
        while (x >= limit);   /* a plain modulo would favour small numbers */
        int j = (int)(x % range), t = v[i];
        v[i] = v[j];
        v[j] = t;
    }
}

#include "heap.h"

#include <stdlib.h>

void ixheap_init(ix_heap *h)
{
    h->items = NULL;
    h->len = h->cap = 0;
}

void ixheap_free(ix_heap *h)
{
    free(h->items);
    ixheap_init(h);
}

static void place(ix_heap *h, size_t i, heap_node *n)
{
    h->items[i] = n;
    n->pos = i;
}

static void sift_up(ix_heap *h, size_t i)
{
    heap_node *n = h->items[i];
    while (i > 0) {
        size_t parent = (i - 1) / 2;
        if (h->items[parent]->key <= n->key)
            break;
        place(h, i, h->items[parent]);
        i = parent;
    }
    place(h, i, n);
}

static void sift_down(ix_heap *h, size_t i)
{
    heap_node *n = h->items[i];
    for (;;) {
        size_t l = 2 * i + 1, r = l + 1, m = i;
        long best = n->key;
        if (l < h->len && h->items[l]->key < best) {
            m = l;
            best = h->items[l]->key;
        }
        if (r < h->len && h->items[r]->key < best)
            m = r;
        if (m == i)
            break;
        place(h, i, h->items[m]);
        i = m;
    }
    place(h, i, n);
}

/* O(log n) */
int ixheap_push(ix_heap *h, heap_node *n)
{
    if (h->len == h->cap) {
        size_t cap = h->cap ? h->cap * 2 : 16;
        heap_node **p = realloc(h->items, cap * sizeof *p);
        if (!p)
            return -1;
        h->items = p;
        h->cap = cap;
    }
    place(h, h->len, n);
    sift_up(h, h->len++);
    return 0;
}

heap_node *ixheap_peek(const ix_heap *h)
{
    return h->len ? h->items[0] : NULL;
}

/* O(log n): the stored position finds the item without a search; the last
 * item fills the hole and moves up or down as needed. */
void ixheap_remove(ix_heap *h, heap_node *n)
{
    size_t i = n->pos;
    if (i >= h->len || h->items[i] != n)
        return;
    h->len--;
    if (i == h->len)
        return;
    heap_node *moved = h->items[h->len];
    place(h, i, moved);
    sift_up(h, i);
    sift_down(h, moved->pos);
}

heap_node *ixheap_pop(ix_heap *h)
{
    heap_node *top = ixheap_peek(h);
    if (top)
        ixheap_remove(h, top);
    return top;
}

/* Candidate heap of array positions, ordered by the items' keys. */
static void cand_push(const ix_heap *h, size_t *c, size_t *n, size_t pos)
{
    size_t i = (*n)++;
    while (i > 0) {
        size_t parent = (i - 1) / 2;
        if (h->items[c[parent]]->key <= h->items[pos]->key)
            break;
        c[i] = c[parent];
        i = parent;
    }
    c[i] = pos;
}

static size_t cand_pop(const ix_heap *h, size_t *c, size_t *n)
{
    size_t top = c[0], last = c[--*n], i = 0;
    for (;;) {
        size_t l = 2 * i + 1, r = l + 1, m = i;
        long best = h->items[last]->key;
        if (l < *n && h->items[c[l]]->key < best) {
            m = l;
            best = h->items[c[l]]->key;
        }
        if (r < *n && h->items[c[r]]->key < best)
            m = r;
        if (m == i)
            break;
        c[i] = c[m];
        i = m;
    }
    if (*n)
        c[i] = last;
    return top;
}

/* Every item is larger than its parent, so the next smallest item is always
 * a child of one already taken: pop the best candidate, offer its children. */
size_t ixheap_topk(const ix_heap *h, heap_node **out, size_t k)
{
    if (k > h->len)
        k = h->len;
    if (k == 0)
        return 0;
    size_t *cand = malloc((2 * k + 1) * sizeof *cand), ncand = 0, got = 0;
    if (!cand)
        return 0;
    cand_push(h, cand, &ncand, 0);
    while (got < k && ncand) {
        size_t pos = cand_pop(h, cand, &ncand);
        out[got++] = h->items[pos];
        if (2 * pos + 1 < h->len)
            cand_push(h, cand, &ncand, 2 * pos + 1);
        if (2 * pos + 2 < h->len)
            cand_push(h, cand, &ncand, 2 * pos + 2);
    }
    free(cand);
    return got;
}

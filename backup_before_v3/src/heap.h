#ifndef HEAP_H
#define HEAP_H

#include <stddef.h>

/* Indexed binary min-heap. Items embed a heap_node, which remembers where
 * the item sits in the array, so any item can be removed in O(log n). Bids
 * use key = -price to get max-heap behaviour from the same code. */
typedef struct {
    long key;
    size_t pos;
} heap_node;

typedef struct {
    heap_node **items;
    size_t len, cap;
} ix_heap;

void ixheap_init(ix_heap *h);
void ixheap_free(ix_heap *h);
int ixheap_push(ix_heap *h, heap_node *n);
heap_node *ixheap_peek(const ix_heap *h);
heap_node *ixheap_pop(ix_heap *h);
void ixheap_remove(ix_heap *h, heap_node *n);

/* Writes the k smallest items to out in order without changing the heap.
 * Uses a small side heap of candidates: O(k log k). Returns the count. */
size_t ixheap_topk(const ix_heap *h, heap_node **out, size_t k);

#endif

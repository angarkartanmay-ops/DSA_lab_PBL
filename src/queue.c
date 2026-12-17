#include "queue.h"

#include <stdlib.h>

int queue_init(int_queue *q, size_t cap)
{
    if (cap < 8)
        cap = 8;
    q->buf = malloc(cap * sizeof *q->buf);
    q->head = q->len = 0;
    q->cap = q->buf ? cap : 0;
    return q->buf ? 0 : -1;
}

void queue_free(int_queue *q)
{
    free(q->buf);
    q->buf = NULL;
    q->head = q->len = q->cap = 0;
}

static int queue_grow(int_queue *q)
{
    size_t cap = q->cap ? q->cap * 2 : 8;
    int *b = malloc(cap * sizeof *b);
    if (!b)
        return -1;
    for (size_t i = 0; i < q->len; i++)
        b[i] = q->buf[(q->head + i) % q->cap];
    free(q->buf);
    q->buf = b;
    q->head = 0;
    q->cap = cap;
    return 0;
}

/* Amortised O(1) */
int queue_push(int_queue *q, int v)
{
    if (q->len == q->cap && queue_grow(q) != 0)
        return -1;
    q->buf[(q->head + q->len) % q->cap] = v;
    q->len++;
    return 0;
}

int queue_pop(int_queue *q, int *out)
{
    if (q->len == 0)
        return -1;
    *out = q->buf[q->head];
    q->head = (q->head + 1) % q->cap;
    q->len--;
    return 0;
}

int queue_empty(const int_queue *q)
{
    return q->len == 0;
}

void queue_clear(int_queue *q)
{
    q->head = q->len = 0;
}

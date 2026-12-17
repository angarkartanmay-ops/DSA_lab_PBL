#ifndef QUEUE_H
#define QUEUE_H

#include <stddef.h>

/* FIFO of ints on a growable ring buffer. */
typedef struct {
    int *buf;
    size_t head, len, cap;
} int_queue;

int queue_init(int_queue *q, size_t cap);
void queue_free(int_queue *q);
int queue_push(int_queue *q, int v);
int queue_pop(int_queue *q, int *out);
int queue_empty(const int_queue *q);
void queue_clear(int_queue *q);

#endif

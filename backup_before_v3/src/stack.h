#ifndef STACK_H
#define STACK_H

#include <stddef.h>

/* LIFO of ints on a growable array. */
typedef struct {
    int *buf;
    size_t len, cap;
} int_stack;

int stack_init(int_stack *s, size_t cap);
void stack_free(int_stack *s);
int stack_push(int_stack *s, int v);
int stack_pop(int_stack *s, int *out);
int stack_peek(const int_stack *s, int *out);
int stack_empty(const int_stack *s);

#endif

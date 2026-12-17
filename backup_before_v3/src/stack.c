#include "stack.h"

#include <stdlib.h>

int stack_init(int_stack *s, size_t cap)
{
    if (cap < 8)
        cap = 8;
    s->buf = malloc(cap * sizeof *s->buf);
    s->len = 0;
    s->cap = s->buf ? cap : 0;
    return s->buf ? 0 : -1;
}

void stack_free(int_stack *s)
{
    free(s->buf);
    s->buf = NULL;
    s->len = s->cap = 0;
}

/* Amortised O(1): the array doubles when full. */
int stack_push(int_stack *s, int v)
{
    if (s->len == s->cap) {
        size_t cap = s->cap ? s->cap * 2 : 8;
        int *p = realloc(s->buf, cap * sizeof *p);
        if (!p)
            return -1;
        s->buf = p;
        s->cap = cap;
    }
    s->buf[s->len++] = v;
    return 0;
}

int stack_pop(int_stack *s, int *out)
{
    if (s->len == 0)
        return -1;
    *out = s->buf[--s->len];
    return 0;
}

int stack_peek(const int_stack *s, int *out)
{
    if (s->len == 0)
        return -1;
    *out = s->buf[s->len - 1];
    return 0;
}

int stack_empty(const int_stack *s)
{
    return s->len == 0;
}

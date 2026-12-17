#ifndef LIST_H
#define LIST_H

#include <stddef.h>

/* Append-only singly linked list. The tail pointer keeps appends O(1). */
typedef struct list_node {
    void *data;
    struct list_node *next;
} list_node;

typedef struct {
    list_node *head, *tail;
    size_t len;
} list;

void list_init(list *l);
int list_append(list *l, void *data);
void *list_pop_front(list *l);
/* Unlinks the first node holding data. Returns 0, or -1 if absent. */
int list_remove(list *l, const void *data);
void list_free(list *l, void (*free_data)(void *));

#endif

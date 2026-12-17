#include "list.h"

#include <stdlib.h>

void list_init(list *l)
{
    l->head = l->tail = NULL;
    l->len = 0;
}

int list_append(list *l, void *data)
{
    list_node *n = malloc(sizeof *n);
    if (!n)
        return -1;
    n->data = data;
    n->next = NULL;
    if (l->tail)
        l->tail->next = n;
    else
        l->head = n;
    l->tail = n;
    l->len++;
    return 0;
}

/* O(1). Returns the first item's data, or NULL when empty. */
void *list_pop_front(list *l)
{
    list_node *n = l->head;
    if (!n)
        return NULL;
    void *data = n->data;
    l->head = n->next;
    if (!l->head)
        l->tail = NULL;
    l->len--;
    free(n);
    return data;
}

/* O(n): walk with a pointer to the previous link so the head needs no
 * special case. */
int list_remove(list *l, const void *data)
{
    list_node *prev = NULL;
    for (list_node **pp = &l->head; *pp; prev = *pp, pp = &(*pp)->next) {
        if ((*pp)->data != data)
            continue;
        list_node *n = *pp;
        *pp = n->next;
        if (l->tail == n)
            l->tail = prev;
        l->len--;
        free(n);
        return 0;
    }
    return -1;
}

void list_free(list *l, void (*free_data)(void *))
{
    list_node *n = l->head;
    while (n) {
        list_node *next = n->next;
        if (free_data)
            free_data(n->data);
        free(n);
        n = next;
    }
    list_init(l);
}

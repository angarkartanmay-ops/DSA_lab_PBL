#include "test.h"

#include <stdint.h>
#include <stdlib.h>

#include "hash.h"
#include "heap.h"
#include "list.h"
#include "queue.h"
#include "stack.h"

static void test_list(void)
{
    list l;
    int v[5] = { 0, 1, 2, 3, 4 };
    list_init(&l);
    for (int i = 0; i < 5; i++)
        list_append(&l, &v[i]);
    CHECK(list_remove(&l, &v[0]) == 0);   /* head */
    CHECK(list_remove(&l, &v[2]) == 0);   /* middle */
    CHECK(list_remove(&l, &v[4]) == 0);   /* tail */
    CHECK(list_remove(&l, &v[4]) == -1);
    CHECK(l.len == 2 && l.head->data == &v[1] && l.tail->data == &v[3]);
    list_append(&l, &v[4]);
    CHECK(l.tail->data == &v[4] && l.head->next->next->data == &v[4]);
    CHECK(list_remove(&l, &v[1]) == 0 && list_remove(&l, &v[3]) == 0 && list_remove(&l, &v[4]) == 0);
    CHECK(l.head == NULL && l.tail == NULL && l.len == 0);
    list_free(&l, NULL);
}

static void test_stack_queue(void)
{
    int_stack s;
    int_queue q;
    int x, ok = 1;
    stack_init(&s, 1);
    queue_init(&q, 1);
    for (int i = 0; i < 100; i++) {
        stack_push(&s, i);
        queue_push(&q, i);
    }
    for (int i = 0; i < 100; i++) {
        if (stack_pop(&s, &x) != 0 || x != 99 - i)
            ok = 0;
        if (queue_pop(&q, &x) != 0 || x != i)
            ok = 0;
    }
    CHECK(ok && stack_empty(&s) && queue_empty(&q));
    stack_free(&s);
    queue_free(&q);
}

static void test_hash_heap(void)
{
    hash_table h;
    hash_init(&h, 2);
    CHECK(hash_put(&h, "23CS001", (void *)1) == 0);
    CHECK(hash_put(&h, "23CS001", (void *)2) == 1);
    CHECK((intptr_t)hash_get(&h, "23CS001") == 1);
    hash_free(&h);

    heap_node n[50];
    ix_heap hp;
    ixheap_init(&hp);
    srand(4);
    for (int i = 0; i < 50; i++) {
        n[i].key = rand() % 100;
        ixheap_push(&hp, &n[i]);
    }
    ixheap_remove(&hp, &n[10]);
    long prev = -1;
    int ok = 1;
    heap_node *p;
    while ((p = ixheap_pop(&hp))) {
        if (p->key < prev || p == &n[10])
            ok = 0;
        prev = p->key;
    }
    CHECK(ok);
    ixheap_free(&hp);
}

void test_ds(void)
{
    test_list();
    test_stack_queue();
    test_hash_heap();
}

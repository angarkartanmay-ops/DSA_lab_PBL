#include "graph.h"

#include <stdlib.h>
#include <string.h>

#include "queue.h"
#include "stack.h"

int dag_init(dag *g, int n)
{
    g->n = n;
    g->pre = calloc((size_t)(n > 0 ? n : 1), sizeof *g->pre);
    g->post = calloc((size_t)(n > 0 ? n : 1), sizeof *g->post);
    if (!g->pre || !g->post) {
        dag_free(g);
        return -1;
    }
    return 0;
}

void dag_free(dag *g)
{
    for (int i = 0; g->pre && i < g->n; i++)
        free(g->pre[i].v);
    for (int i = 0; g->post && i < g->n; i++)
        free(g->post[i].v);
    free(g->pre);
    free(g->post);
    memset(g, 0, sizeof *g);
}

int dag_grow(dag *g, int new_n)
{
    if (new_n <= g->n)
        return 0;
    int_vec *pre = realloc(g->pre, (size_t)new_n * sizeof *pre);
    if (pre)
        g->pre = pre;
    int_vec *post = realloc(g->post, (size_t)new_n * sizeof *post);
    if (post)
        g->post = post;
    if (!pre || !post)
        return -1;
    memset(g->pre + g->n, 0, (size_t)(new_n - g->n) * sizeof *pre);
    memset(g->post + g->n, 0, (size_t)(new_n - g->n) * sizeof *post);
    g->n = new_n;
    return 0;
}

static int vec_push(int_vec *a, int x)
{
    if (a->n == a->cap) {
        int cap = a->cap ? a->cap * 2 : 4;
        int *p = realloc(a->v, (size_t)cap * sizeof *p);
        if (!p)
            return -1;
        a->v = p;
        a->cap = cap;
    }
    a->v[a->n++] = x;
    return 0;
}

static int vec_drop(int_vec *a, int x)
{
    for (int i = 0; i < a->n; i++)
        if (a->v[i] == x) {
            memmove(a->v + i, a->v + i + 1, (size_t)(a->n - i - 1) * sizeof *a->v);
            a->n--;
            return 0;
        }
    return -1;
}

static int in_range(const dag *g, int c)
{
    return c >= 0 && c < g->n;
}

int dag_has(const dag *g, int course, int req)
{
    if (!in_range(g, course))
        return 0;
    for (int i = 0; i < g->pre[course].n; i++)
        if (g->pre[course].v[i] == req)
            return 1;
    return 0;
}

int dag_reaches(const dag *g, int from, int to)
{
    if (!in_range(g, from) || !in_range(g, to))
        return 0;
    unsigned char *seen = calloc((size_t)g->n, 1);
    int_stack st;
    if (!seen || stack_init(&st, 16) != 0) {
        free(seen);
        return -1;
    }
    int found = 0, u;
    stack_push(&st, from);
    seen[from] = 1;
    while (!found && stack_pop(&st, &u) == 0) {
        if (u == to) {
            found = 1;
            break;
        }
        for (int i = 0; i < g->post[u].n; i++) {
            int v = g->post[u].v[i];
            if (!seen[v]) {
                seen[v] = 1;
                stack_push(&st, v);
            }
        }
    }
    stack_free(&st);
    free(seen);
    return found;
}

int dag_add(dag *g, int course, int req)
{
    if (!in_range(g, course) || !in_range(g, req))
        return DAG_MISSING;
    if (course == req)
        return DAG_SELF;
    if (dag_has(g, course, req))
        return DAG_EXISTS;
    int r = dag_reaches(g, course, req);
    if (r < 0)
        return DAG_NOMEM;
    if (r)
        return DAG_CYCLE;
    if (vec_push(&g->pre[course], req) != 0)
        return DAG_NOMEM;
    if (vec_push(&g->post[req], course) != 0) {
        vec_drop(&g->pre[course], req);
        return DAG_NOMEM;
    }
    return DAG_OK;
}

int dag_remove(dag *g, int course, int req)
{
    if (!in_range(g, course) || !in_range(g, req))
        return DAG_MISSING;
    if (vec_drop(&g->pre[course], req) != 0)
        return DAG_MISSING;
    vec_drop(&g->post[req], course);
    return DAG_OK;
}

/* Shared Kahn loop: start from every course whose remaining prerequisites
 * are all satisfied, release its dependents as it is placed. O(V + E). */
static int kahn(const dag *g, const unsigned char *done, int *out)
{
    int *indeg = calloc((size_t)g->n, sizeof *indeg);
    int_queue q;
    if (!indeg || queue_init(&q, (size_t)g->n) != 0) {
        free(indeg);
        return -1;
    }
    for (int c = 0; c < g->n; c++) {
        out[c] = 0;
        if (done && done[c])
            continue;
        for (int i = 0; i < g->pre[c].n; i++)
            indeg[c] += !(done && done[g->pre[c].v[i]]);
        if (indeg[c] == 0) {
            out[c] = 1;
            queue_push(&q, c);
        }
    }
    int placed = 0, u;
    while (queue_pop(&q, &u) == 0) {
        placed++;
        for (int i = 0; i < g->post[u].n; i++) {
            int v = g->post[u].v[i];
            if (done && done[v])
                continue;
            if (out[u] + 1 > out[v])
                out[v] = out[u] + 1;
            if (--indeg[v] == 0)
                queue_push(&q, v);
        }
    }
    queue_free(&q);
    free(indeg);
    return placed;
}

int dag_levels(const dag *g, int *level)
{
    return kahn(g, NULL, level);
}

int dag_plan(const dag *g, const unsigned char *done, int *term)
{
    return kahn(g, done, term);
}

int dag_ancestors(const dag *g, int course, unsigned char *mark)
{
    memset(mark, 0, (size_t)g->n);
    if (!in_range(g, course))
        return -1;
    int_queue q;
    if (queue_init(&q, 16) != 0)
        return -1;
    int u, count = 0;
    queue_push(&q, course);
    while (queue_pop(&q, &u) == 0) {
        for (int i = 0; i < g->pre[u].n; i++) {
            int v = g->pre[u].v[i];
            if (mark[v])
                continue;
            mark[v] = 1;
            count++;
            queue_push(&q, v);
        }
    }
    queue_free(&q);
    return count;
}

#ifndef GRAPH_H
#define GRAPH_H

/* Prerequisite graph: an edge req -> course means req must be passed before
 * course. Kept acyclic: an edge that would close a cycle is refused. */
typedef struct {
    int *v;
    int n, cap;
} int_vec;

typedef struct {
    int n;
    int_vec *pre;    /* pre[c]: what c requires */
    int_vec *post;   /* post[c]: what c unlocks */
} dag;

enum { DAG_OK = 0, DAG_EXISTS, DAG_CYCLE, DAG_SELF, DAG_MISSING, DAG_NOMEM };

int dag_init(dag *g, int n);
void dag_free(dag *g);
/* Adds courses n..new_n-1 with no edges. */
int dag_grow(dag *g, int new_n);

int dag_has(const dag *g, int course, int req);
/* O(V + E): a depth-first search with an explicit stack from course along
 * "unlocks" edges; if it reaches req, req already depends on course. */
int dag_add(dag *g, int course, int req);
int dag_remove(dag *g, int course, int req);
int dag_reaches(const dag *g, int from, int to);

/* Kahn's algorithm with a queue. level[c] = 1 for a course with no
 * prerequisites, otherwise 1 + the largest level among them. Returns the
 * number of courses placed (equals n when the graph is acyclic). */
int dag_levels(const dag *g, int *level);

/* Like dag_levels but courses with done[c] set count as already passed:
 * term[c] = 0 for them, otherwise the earliest term (1, 2, ...) the course
 * can be taken if every term takes everything that is open. */
int dag_plan(const dag *g, const unsigned char *done, int *term);

/* Marks every course c transitively requires (BFS over "requires" edges). */
int dag_ancestors(const dag *g, int course, unsigned char *mark);

#endif

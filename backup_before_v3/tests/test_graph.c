#include "test.h"

#include "graph.h"

/* 0 Programming, 1 Discrete, 2 Data Structures (0,1), 3 Algorithms (2,1),
 * 4 Compilers (3), 5 Calculus (isolated) */
static void build(dag *g)
{
    dag_init(g, 6);
    dag_add(g, 2, 0);
    dag_add(g, 2, 1);
    dag_add(g, 3, 2);
    dag_add(g, 3, 1);
    dag_add(g, 4, 3);
}

void test_graph(void)
{
    dag g;
    build(&g);
    CHECK(dag_has(&g, 3, 2) && !dag_has(&g, 2, 3));
    CHECK(dag_add(&g, 3, 2) == DAG_EXISTS);
    CHECK(dag_add(&g, 2, 2) == DAG_SELF);
    CHECK(dag_add(&g, 0, 4) == DAG_CYCLE);    /* 4 already needs 0 */
    CHECK(dag_add(&g, 1, 3) == DAG_CYCLE);
    CHECK(dag_add(&g, 9, 1) == DAG_MISSING);
    CHECK(dag_reaches(&g, 0, 4) == 1 && dag_reaches(&g, 4, 0) == 0);

    int level[6];
    CHECK(dag_levels(&g, level) == 6);
    CHECK(level[0] == 1 && level[1] == 1 && level[5] == 1);
    CHECK(level[2] == 2 && level[3] == 3 && level[4] == 4);

    unsigned char mark[6];
    CHECK(dag_ancestors(&g, 4, mark) == 4);
    CHECK(mark[0] && mark[1] && mark[2] && mark[3] && !mark[5] && !mark[4]);
    CHECK(dag_ancestors(&g, 0, mark) == 0);

    /* a student who passed Programming and Discrete */
    unsigned char done[6] = { 1, 1, 0, 0, 0, 0 };
    int term[6];
    CHECK(dag_plan(&g, done, term) == 4);
    CHECK(term[0] == 0 && term[1] == 0 && term[2] == 1 && term[3] == 2 && term[4] == 3 && term[5] == 1);

    CHECK(dag_remove(&g, 3, 2) == DAG_OK);
    CHECK(dag_remove(&g, 3, 2) == DAG_MISSING);
    CHECK(dag_add(&g, 2, 3) == DAG_OK);       /* allowed now, no cycle */
    CHECK(dag_levels(&g, level) == 6 && level[2] == 3);
    dag_free(&g);
}

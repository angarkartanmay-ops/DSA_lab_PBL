#ifndef TEST_H
#define TEST_H

#include <stdio.h>

extern int test_failures;
extern int test_checks;

#define CHECK(cond)                                                        \
    do {                                                                   \
        test_checks++;                                                     \
        if (!(cond)) {                                                     \
            test_failures++;                                               \
            fprintf(stderr, "  FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
        }                                                                  \
    } while (0)

void test_ds(void);
void test_tree(void);
void test_graph(void);
void test_registry(void);
void test_roster(void);
void test_import(void);
void test_plan(void);
void test_scheme(void);
void test_json(void);
void test_http(void);
void test_export(void);

#endif

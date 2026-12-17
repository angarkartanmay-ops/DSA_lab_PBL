#include "test.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "tree.h"
#include "trie.h"

static int avl_ok(const tree_node *n, int *h)
{
    if (!n) {
        *h = 0;
        return 1;
    }
    int lh, rh;
    if (!avl_ok(n->left, &lh) || !avl_ok(n->right, &rh))
        return 0;
    if (n->left && strcmp(n->left->key, n->key) >= 0)
        return 0;
    if (n->right && strcmp(n->right->key, n->key) <= 0)
        return 0;
    if (abs(lh - rh) > 1)
        return 0;
    *h = 1 + (lh > rh ? lh : rh);
    return *h == n->height;
}

static void collect(const tree_node *n, void *ctx)
{
    char *buf = ctx;
    strcat(buf, n->key);
    strcat(buf, " ");
}

static void test_avl_bst(void)
{
    tree_node *avl = NULL, *bst = NULL;
    char key[16];
    int dup, n = 2000;
    for (int i = 0; i < n; i++) {
        snprintf(key, sizeof key, "K%05d", i);   /* sorted order: worst case */
        avl = avl_insert(avl, key, i, &dup);
        bst = bst_insert(bst, key, i, &dup);
    }
    int h;
    CHECK(avl_ok(avl, &h));
    CHECK(tree_height(avl) <= (int)(1.45 * log2(n + 2)));
    CHECK(tree_height(bst) == n);   /* a linked list in disguise */
    CHECK(tree_size(avl) == n && tree_size(bst) == n);
    CHECK(tree_find(avl, "K01234") == 1234 && tree_find(bst, "K01234") == 1234);
    CHECK(tree_find(avl, "K99999") == -1);
    avl_insert(avl, "K00007", 99, &dup);
    CHECK(dup && tree_find(avl, "K00007") == 7);
    tree_free(avl);
    tree_free(bst);

    /* random order keeps the AVL invariant too */
    avl = NULL;
    srand(5);
    for (int i = 0; i < 1500; i++) {
        snprintf(key, sizeof key, "R%05d", rand() % 3000);
        avl = avl_insert(avl, key, i, &dup);
    }
    CHECK(avl_ok(avl, &h));
    tree_free(avl);

    /* range: codes at the 200 level only */
    const char *codes[] = { "CS301", "CS101", "CS205", "MA201", "CS201", "CS299", "CS300" };
    avl = NULL;
    for (int i = 0; i < 7; i++)
        avl = avl_insert(avl, codes[i], i, &dup);
    char buf[128] = "";
    tree_range(avl, "CS2", "CS3", collect, buf);
    CHECK(strcmp(buf, "CS201 CS205 CS299 ") == 0);
    buf[0] = '\0';
    tree_range(avl, "", "\x7f", collect, buf);
    CHECK(strcmp(buf, "CS101 CS201 CS205 CS299 CS300 CS301 MA201 ") == 0);
    tree_free(avl);
    CHECK(tree_height(NULL) == 0 && tree_size(NULL) == 0);
}

static void test_trie(void)
{
    trie_node *t = trie_new();
    trie_add_text(t, "CS201 Data Structures", 0);
    trie_add_text(t, "CS301 Design and Analysis of Algorithms", 1);
    trie_add_text(t, "CS303 Database Systems, data data", 2);
    int n;
    const int *ids = trie_prefix(t, "dat", &n);
    CHECK(n == 2 && ids[0] == 0 && ids[1] == 2);
    ids = trie_prefix(t, "DATA", &n);
    CHECK(n == 2);
    ids = trie_prefix(t, "cs3", &n);
    CHECK(n == 2 && ids[0] == 1 && ids[1] == 2);
    CHECK(trie_prefix(t, "xyz", &n) == NULL && n == 0);
    CHECK(trie_prefix(t, "", &n) == NULL && n == 0);
    CHECK(trie_prefix(t, "d-t", &n) == NULL && n == 0);
    ids = trie_prefix(t, "a", &n);   /* "and", "analysis", "algorithms" all in 1 */
    CHECK(n == 1 && ids[0] == 1);
    trie_free(t);
}

void test_tree(void)
{
    test_avl_bst();
    test_trie();
}

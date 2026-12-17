#include "tree.h"

#include <stdlib.h>
#include <string.h>

static int height(const tree_node *n)
{
    return n ? n->height : 0;
}

static void update(tree_node *n)
{
    int l = height(n->left), r = height(n->right);
    n->height = 1 + (l > r ? l : r);
}

static tree_node *new_node(const char *key, int value)
{
    tree_node *n = calloc(1, sizeof *n);
    size_t len = strlen(key);
    if (!n || !(n->key = malloc(len + 1))) {
        free(n);
        return NULL;
    }
    memcpy(n->key, key, len + 1);
    n->value = value;
    n->height = 1;
    return n;
}

static tree_node *rotate_right(tree_node *y)
{
    tree_node *x = y->left;
    y->left = x->right;
    x->right = y;
    update(y);
    update(x);
    return x;
}

static tree_node *rotate_left(tree_node *x)
{
    tree_node *y = x->right;
    x->right = y->left;
    y->left = x;
    update(x);
    update(y);
    return y;
}

/* After an insert below n, at most one single or double rotation restores
 * |height(left) - height(right)| <= 1. */
static tree_node *rebalance(tree_node *n)
{
    update(n);
    int bal = height(n->left) - height(n->right);
    if (bal > 1) {
        if (height(n->left->left) < height(n->left->right))
            n->left = rotate_left(n->left);
        return rotate_right(n);
    }
    if (bal < -1) {
        if (height(n->right->right) < height(n->right->left))
            n->right = rotate_right(n->right);
        return rotate_left(n);
    }
    return n;
}

/* O(log n): recursion depth is the tree height, which AVL keeps near
 * 1.44 log2 n. */
tree_node *avl_insert(tree_node *root, const char *key, int value, int *dup)
{
    if (!root) {
        *dup = 0;
        return new_node(key, value);
    }
    int c = strcmp(key, root->key);
    if (c == 0) {
        *dup = 1;
        return root;
    }
    tree_node *child = avl_insert(c < 0 ? root->left : root->right, key, value, dup);
    if (!child)
        return NULL;
    if (c < 0)
        root->left = child;
    else
        root->right = child;
    return *dup ? root : rebalance(root);
}

/* Iterative so a degenerate tree (sorted input) cannot overflow the call
 * stack. O(height), which is O(n) in that case. Heights are not kept up to
 * date here; tree_height measures the real height. */
tree_node *bst_insert(tree_node *root, const char *key, int value, int *dup)
{
    *dup = 0;
    tree_node **slot = &root;
    while (*slot) {
        int c = strcmp(key, (*slot)->key);
        if (c == 0) {
            *dup = 1;
            return root;
        }
        slot = c < 0 ? &(*slot)->left : &(*slot)->right;
    }
    tree_node *n = new_node(key, value);
    if (!n)
        return NULL;
    *slot = n;
    return root;
}

int tree_find(const tree_node *root, const char *key)
{
    while (root) {
        int c = strcmp(key, root->key);
        if (c == 0)
            return root->value;
        root = c < 0 ? root->left : root->right;
    }
    return -1;
}

/* Depth-first walk with an explicit stack of (node, depth) pairs, so even a
 * 16,000-deep degenerate tree is safe. Fills *height and *count. */
static int walk(const tree_node *root, int *height, int *count)
{
    typedef struct { const tree_node *n; int d; } frame;
    size_t cap = 64, len = 0;
    frame *st = malloc(cap * sizeof *st);
    if (!st)
        return -1;
    *height = *count = 0;
    if (root)
        st[len++] = (frame){ root, 1 };
    while (len) {
        frame f = st[--len];
        (*count)++;
        if (f.d > *height)
            *height = f.d;
        if (len + 2 > cap) {
            frame *p = realloc(st, cap * 2 * sizeof *p);
            if (!p) {
                free(st);
                return -1;
            }
            st = p;
            cap *= 2;
        }
        if (f.n->left)
            st[len++] = (frame){ f.n->left, f.d + 1 };
        if (f.n->right)
            st[len++] = (frame){ f.n->right, f.d + 1 };
    }
    free(st);
    return 0;
}

int tree_height(const tree_node *root)
{
    int h, n;
    return walk(root, &h, &n) == 0 ? h : -1;
}

int tree_size(const tree_node *root)
{
    int h, n;
    return walk(root, &h, &n) == 0 ? n : -1;
}

void tree_free(tree_node *root)
{
    while (root) {
        if (root->left) {
            /* rotate the left child up: frees every node without recursion */
            tree_node *l = root->left;
            root->left = l->right;
            l->right = root;
            root = l;
        } else {
            tree_node *r = root->right;
            free(root->key);
            free(root);
            root = r;
        }
    }
}

void tree_range(const tree_node *root, const char *lo, const char *hi,
                void (*fn)(const tree_node *, void *), void *ctx)
{
    if (!root)
        return;
    int above_lo = strcmp(root->key, lo) >= 0, below_hi = strcmp(root->key, hi) < 0;
    if (above_lo)
        tree_range(root->left, lo, hi, fn, ctx);
    if (above_lo && below_hi)
        fn(root, ctx);
    if (below_hi)
        tree_range(root->right, lo, hi, fn, ctx);
}

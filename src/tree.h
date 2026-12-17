#ifndef TREE_H
#define TREE_H

/* Binary search tree on string keys. The same node type serves two trees:
 * avl_insert keeps it height-balanced, bst_insert does not (kept only to show
 * what happens when keys arrive in sorted order). */
typedef struct tree_node {
    char *key;
    int value;
    int height;
    struct tree_node *left, *right;
} tree_node;

/* Both return the new root, or NULL on OOM (the old tree is then freed by the
 * caller as usual). *dup is set when the key already exists. */
tree_node *avl_insert(tree_node *root, const char *key, int value, int *dup);
tree_node *bst_insert(tree_node *root, const char *key, int value, int *dup);

/* Returns the value for key, or -1. O(height). */
int tree_find(const tree_node *root, const char *key);
int tree_height(const tree_node *root);
int tree_size(const tree_node *root);
void tree_free(tree_node *root);

/* In-order walk of keys in [lo, hi), calling fn for each. Subtrees entirely
 * outside the range are skipped, so it costs O(height + matches). */
void tree_range(const tree_node *root, const char *lo, const char *hi,
                void (*fn)(const tree_node *, void *), void *ctx);

#endif

#ifndef TRIE_H
#define TRIE_H

/* Prefix tree over lowercase letters and digits. Each node records which
 * courses have a word passing through it, so a prefix lookup is one walk
 * down the tree: O(length of the prefix), independent of catalog size. */
#define TRIE_ALPHA 36

typedef struct trie_node {
    struct trie_node *next[TRIE_ALPHA];
    int *ids;          /* courses with a word through this node, ascending */
    int nids, cap;
} trie_node;

trie_node *trie_new(void);
void trie_free(trie_node *t);

/* Splits text into words (non-alphanumerics separate them) and inserts each
 * word for id. Returns 0 or -1 on OOM. */
int trie_add_text(trie_node *t, const char *text, int id);

/* Ids of courses with a word starting with prefix (case-insensitive), or
 * NULL with *n = 0 when nothing matches. The array belongs to the trie. */
const int *trie_prefix(const trie_node *t, const char *prefix, int *n);

#endif

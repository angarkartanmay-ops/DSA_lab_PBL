#include "trie.h"

#include <ctype.h>
#include <stdlib.h>

static int slot_of(char c)
{
    c = (char)tolower((unsigned char)c);
    if (c >= 'a' && c <= 'z')
        return c - 'a';
    if (c >= '0' && c <= '9')
        return 26 + (c - '0');
    return -1;
}

trie_node *trie_new(void)
{
    return calloc(1, sizeof(trie_node));
}

void trie_free(trie_node *t)
{
    if (!t)
        return;
    for (int i = 0; i < TRIE_ALPHA; i++)
        trie_free(t->next[i]);   /* depth is the longest word, so recursion is fine */
    free(t->ids);
    free(t);
}

/* Ids arrive in increasing order per course, so "already last" is enough to
 * avoid duplicates when a course repeats a word. */
static int note_id(trie_node *n, int id)
{
    if (n->nids && n->ids[n->nids - 1] == id)
        return 0;
    if (n->nids == n->cap) {
        int cap = n->cap ? n->cap * 2 : 4;
        int *p = realloc(n->ids, (size_t)cap * sizeof *p);
        if (!p)
            return -1;
        n->ids = p;
        n->cap = cap;
    }
    n->ids[n->nids++] = id;
    return 0;
}

int trie_add_text(trie_node *t, const char *text, int id)
{
    const char *p = text;
    while (*p) {
        while (*p && slot_of(*p) < 0)
            p++;
        trie_node *n = t;
        while (*p && slot_of(*p) >= 0) {
            int s = slot_of(*p++);
            if (!n->next[s] && !(n->next[s] = trie_new()))
                return -1;
            n = n->next[s];
            if (note_id(n, id) != 0)
                return -1;
        }
    }
    return 0;
}

const int *trie_prefix(const trie_node *t, const char *prefix, int *n)
{
    *n = 0;
    if (!*prefix)
        return NULL;
    for (const char *p = prefix; *p; p++) {
        int s = slot_of(*p);
        if (s < 0 || !(t = t->next[s]))
            return NULL;
    }
    *n = t->nids;
    return t->ids;
}

#include "bench.h"

#include <ctype.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "tree.h"
#include "trie.h"

const int bench_sizes[] = { 1000, 2000, 4000, 8000, 16000 };
const int bench_nsizes = (int)(sizeof bench_sizes / sizeof bench_sizes[0]);

#define VOCAB 400
#define WORDS 3

double now_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1e3 + ts.tv_nsec / 1e6;
}

static unsigned rng_state;

static unsigned rng(void)
{
    rng_state ^= rng_state << 13;
    rng_state ^= rng_state >> 17;
    rng_state ^= rng_state << 5;
    return rng_state;
}

/* Inserting keys in sorted order is the worst case for a plain BST: every
 * key goes to the right of the last, so the tree is a list of height n. */
static int bench_trees(int n, bench_row *out)
{
    char key[16];
    tree_node *avl = NULL, *bst = NULL;
    int dup, found = 0;
    double t = now_ms();
    for (int i = 0; i < n; i++) {
        snprintf(key, sizeof key, "C%06d", i);
        if (!(avl = avl_insert(avl, key, i, &dup)))
            return -1;
    }
    for (int i = 0; i < n; i++) {
        snprintf(key, sizeof key, "C%06d", i);
        found += tree_find(avl, key) == i;
    }
    out->avl_ms = now_ms() - t;
    t = now_ms();
    for (int i = 0; i < n; i++) {
        snprintf(key, sizeof key, "C%06d", i);
        tree_node *root = bst_insert(bst, key, i, &dup);
        if (!root) {
            tree_free(avl);
            tree_free(bst);
            return -1;
        }
        bst = root;
    }
    for (int i = 0; i < n; i++) {
        snprintf(key, sizeof key, "C%06d", i);
        found += tree_find(bst, key) == i;
    }
    out->bst_ms = now_ms() - t;
    out->avl_height = tree_height(avl);
    out->bst_height = tree_height(bst);
    tree_free(avl);
    tree_free(bst);
    return found == 2 * n ? 0 : -1;
}

static int has_prefix(const char *word, const char *prefix)
{
    while (*prefix)
        if (tolower((unsigned char)*word++) != *prefix++)
            return 0;
    return 1;
}

/* n titles of three words drawn from a fixed vocabulary; the same prefix
 * queries go to the trie (one walk down) and to a scan of every title. */
static int bench_search(int n, bench_row *out)
{
    char vocab[VOCAB][8];
    rng_state = 99u;
    for (int v = 0; v < VOCAB; v++) {
        for (int k = 0; k < 6; k++)
            vocab[v][k] = (char)('a' + rng() % 26);
        vocab[v][6] = '\0';
    }
    int *title = malloc((size_t)n * WORDS * sizeof *title);
    trie_node *t = trie_new();
    if (!title || !t) {
        free(title);
        trie_free(t);
        return -1;
    }
    for (int i = 0; i < n; i++) {
        char text[32] = "";
        for (int w = 0; w < WORDS; w++) {
            title[i * WORDS + w] = (int)(rng() % VOCAB);
            strcat(text, vocab[title[i * WORDS + w]]);
            strcat(text, " ");
        }
        trie_add_text(t, text, i);
    }
    char queries[BENCH_PREFIX_QUERIES][4];
    for (int q = 0; q < BENCH_PREFIX_QUERIES; q++) {
        memcpy(queries[q], vocab[rng() % VOCAB], 3);
        queries[q][3] = '\0';
    }
    double t0 = now_ms();
    for (int q = 0; q < BENCH_PREFIX_QUERIES; q++) {
        int cnt;
        const int *ids = trie_prefix(t, queries[q], &cnt);
        for (int i = 0; i < cnt; i++)     /* read every match, as the scan does */
            out->trie_sum += ids[i];
        out->trie_hits += cnt;
    }
    out->trie_ms = now_ms() - t0;
    t0 = now_ms();
    for (int q = 0; q < BENCH_PREFIX_QUERIES; q++) {
        for (int i = 0; i < n; i++) {
            int hit = 0;
            for (int w = 0; w < WORDS && !hit; w++)
                hit = has_prefix(vocab[title[i * WORDS + w]], queries[q]);
            out->scan_hits += hit;
            out->scan_sum += hit ? i : 0;
        }
    }
    out->scan_ms = now_ms() - t0;
    free(title);
    trie_free(t);
    return 0;
}

int bench_run(int n, bench_row *out)
{
    memset(out, 0, sizeof *out);
    out->n = n;
    if (n < 1 || bench_trees(n, out) != 0)
        return -1;
    return bench_search(n, out);
}

void bench_print(FILE *fp, int max_n)
{
    fprintf(fp, "%7s %8s %8s %10s %10s %10s %10s\n", "n", "avl h", "bst h", "avl ms", "bst ms",
            "trie ms", "scan ms");
    for (int i = 0; i < bench_nsizes && bench_sizes[i] <= max_n; i++) {
        bench_row r;
        if (bench_run(bench_sizes[i], &r) != 0)
            continue;
        fprintf(fp, "%7d %8d %8d %10.2f %10.2f %10.3f %10.2f%s\n", r.n, r.avl_height, r.bst_height,
                r.avl_ms, r.bst_ms, r.trie_ms, r.scan_ms,
                r.trie_hits == r.scan_hits && r.trie_sum == r.scan_sum ? "" : "  MISMATCH");
    }
}

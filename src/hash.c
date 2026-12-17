#include "hash.h"

#include <stdlib.h>
#include <string.h>

static size_t hash_str(const char *s)
{
    size_t h = 1469598103934665603ULL; /* FNV-1a */
    while (*s) {
        h ^= (unsigned char)*s++;
        h *= 1099511628211ULL;
    }
    return h;
}

int hash_init(hash_table *h, size_t nbuckets)
{
    if (nbuckets < 8)
        nbuckets = 8;
    h->buckets = calloc(nbuckets, sizeof *h->buckets);
    h->nbuckets = h->buckets ? nbuckets : 0;
    h->count = 0;
    return h->buckets ? 0 : -1;
}

void hash_free(hash_table *h)
{
    for (size_t i = 0; i < h->nbuckets; i++) {
        hash_entry *e = h->buckets[i];
        while (e) {
            hash_entry *next = e->next;
            free(e->key);
            free(e);
            e = next;
        }
    }
    free(h->buckets);
    h->buckets = NULL;
    h->nbuckets = h->count = 0;
}

static int hash_grow(hash_table *h)
{
    size_t n = h->nbuckets * 2;
    hash_entry **b = calloc(n, sizeof *b);
    if (!b)
        return -1;
    for (size_t i = 0; i < h->nbuckets; i++) {
        hash_entry *e = h->buckets[i];
        while (e) {
            hash_entry *next = e->next;
            size_t j = hash_str(e->key) % n;
            e->next = b[j];
            b[j] = e;
            e = next;
        }
    }
    free(h->buckets);
    h->buckets = b;
    h->nbuckets = n;
    return 0;
}

/* Average O(1); the table doubles once the load factor passes 0.75. */
int hash_put(hash_table *h, const char *key, void *value)
{
    if (hash_get(h, key))
        return 1;
    if (h->count * 4 >= h->nbuckets * 3 && hash_grow(h) != 0)
        return -1;
    hash_entry *e = malloc(sizeof *e);
    if (!e)
        return -1;
    size_t len = strlen(key);
    e->key = malloc(len + 1);
    if (!e->key) {
        free(e);
        return -1;
    }
    memcpy(e->key, key, len + 1);
    e->value = value;
    size_t i = hash_str(key) % h->nbuckets;
    e->next = h->buckets[i];
    h->buckets[i] = e;
    h->count++;
    return 0;
}

void *hash_get(const hash_table *h, const char *key)
{
    if (!h->nbuckets)
        return NULL;
    for (hash_entry *e = h->buckets[hash_str(key) % h->nbuckets]; e; e = e->next)
        if (strcmp(e->key, key) == 0)
            return e->value;
    return NULL;
}

int hash_remove(hash_table *h, const char *key)
{
    if (!h->nbuckets)
        return -1;
    hash_entry **pp = &h->buckets[hash_str(key) % h->nbuckets];
    for (; *pp; pp = &(*pp)->next) {
        if (strcmp((*pp)->key, key) == 0) {
            hash_entry *e = *pp;
            *pp = e->next;
            free(e->key);
            free(e);
            h->count--;
            return 0;
        }
    }
    return -1;
}

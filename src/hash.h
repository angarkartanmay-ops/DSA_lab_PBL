#ifndef HASH_H
#define HASH_H

#include <stddef.h>

typedef struct hash_entry {
    char *key;
    void *value;
    struct hash_entry *next;
} hash_entry;

typedef struct {
    hash_entry **buckets;
    size_t nbuckets;
    size_t count;
} hash_table;

int hash_init(hash_table *h, size_t nbuckets);
void hash_free(hash_table *h);

/* 0 on insert, 1 if the key already exists (value untouched), -1 on OOM. */
int hash_put(hash_table *h, const char *key, void *value);
void *hash_get(const hash_table *h, const char *key);
int hash_remove(hash_table *h, const char *key);

#endif

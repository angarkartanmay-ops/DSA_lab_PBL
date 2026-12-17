#ifndef JSON_H
#define JSON_H

#include <stddef.h>

/* Growable string buffer. After an allocation failure oom is set and further
 * writes are ignored, so callers check once at the end. */
typedef struct {
    char *buf;
    size_t len, cap;
    int oom;
} sbuf;

void sb_init(sbuf *b);
void sb_free(sbuf *b);
int sb_reserve(sbuf *b, size_t extra);
void sb_putc(sbuf *b, char c);
void sb_puts(sbuf *b, const char *s);
void sb_printf(sbuf *b, const char *fmt, ...);

void json_str(sbuf *b, const char *s);
void json_num(sbuf *b, double v);        /* null when not finite */
void json_key(sbuf *b, const char *key); /* "key": */

enum { J_NULL, J_BOOL, J_NUM, J_STR, J_ARR, J_OBJ };

typedef struct json_value {
    int type;
    int boolean;
    double num;
    char *str;
    struct json_value **items;
    char **keys;               /* objects only, parallel to items */
    int len, cap;
} json_value;

#define JSON_MAX_DEPTH 32

json_value *json_parse(const char *text, size_t len, char *err, size_t errlen);
void json_free(json_value *v);

const json_value *json_get(const json_value *obj, const char *key);
const char *json_get_str(const json_value *obj, const char *key);
/* 0 if key holds a number, -1 otherwise. */
int json_get_num(const json_value *obj, const char *key, double *out);

#endif

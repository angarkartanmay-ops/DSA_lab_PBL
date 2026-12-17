#include "json.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void sb_init(sbuf *b)
{
    b->buf = NULL;
    b->len = b->cap = 0;
    b->oom = 0;
}

void sb_free(sbuf *b)
{
    free(b->buf);
    sb_init(b);
}

int sb_reserve(sbuf *b, size_t extra)
{
    if (b->oom)
        return -1;
    if (b->len + extra + 1 <= b->cap)
        return 0;
    size_t cap = b->cap ? b->cap : 256;
    while (cap < b->len + extra + 1)
        cap *= 2;
    char *p = realloc(b->buf, cap);
    if (!p) {
        b->oom = 1;
        return -1;
    }
    b->buf = p;
    b->cap = cap;
    return 0;
}

void sb_putc(sbuf *b, char c)
{
    if (sb_reserve(b, 1) == 0) {
        b->buf[b->len++] = c;
        b->buf[b->len] = '\0';
    }
}

void sb_puts(sbuf *b, const char *s)
{
    size_t n = strlen(s);
    if (sb_reserve(b, n) == 0) {
        memcpy(b->buf + b->len, s, n + 1);
        b->len += n;
    }
}

void sb_printf(sbuf *b, const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (n < 0 || sb_reserve(b, (size_t)n) != 0)
        return;
    va_start(ap, fmt);
    vsnprintf(b->buf + b->len, (size_t)n + 1, fmt, ap);
    va_end(ap);
    b->len += (size_t)n;
}

void json_str(sbuf *b, const char *s)
{
    sb_putc(b, '"');
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        switch (*p) {
        case '"': sb_puts(b, "\\\""); break;
        case '\\': sb_puts(b, "\\\\"); break;
        case '\n': sb_puts(b, "\\n"); break;
        case '\r': sb_puts(b, "\\r"); break;
        case '\t': sb_puts(b, "\\t"); break;
        default:
            if (*p < 0x20)
                sb_printf(b, "\\u%04x", *p);
            else
                sb_putc(b, (char)*p);
        }
    }
    sb_putc(b, '"');
}

void json_num(sbuf *b, double v)
{
    if (!isfinite(v))
        sb_puts(b, "null");
    else if (v == floor(v) && fabs(v) < 1e15)
        sb_printf(b, "%.0f", v);
    else
        sb_printf(b, "%.6g", v);
}

void json_key(sbuf *b, const char *key)
{
    json_str(b, key);
    sb_putc(b, ':');
}

typedef struct {
    const char *p, *end;
    const char *err;
    int depth;
} parser;

static json_value *parse_value(parser *ps);

static void skip_ws(parser *ps)
{
    while (ps->p < ps->end && (*ps->p == ' ' || *ps->p == '\t' ||
                               *ps->p == '\n' || *ps->p == '\r'))
        ps->p++;
}

static json_value *new_value(parser *ps, int type)
{
    json_value *v = calloc(1, sizeof *v);
    if (!v)
        ps->err = "out of memory";
    else
        v->type = type;
    return v;
}

static int push_item(json_value *v, char *key, json_value *item)
{
    if (v->len == v->cap) {
        int cap = v->cap ? v->cap * 2 : 4;
        json_value **items = realloc(v->items, (size_t)cap * sizeof *items);
        if (!items)
            return -1;
        v->items = items;
        if (v->type == J_OBJ) {
            char **keys = realloc(v->keys, (size_t)cap * sizeof *keys);
            if (!keys)
                return -1;
            v->keys = keys;
        }
        v->cap = cap;
    }
    if (v->type == J_OBJ)
        v->keys[v->len] = key;
    v->items[v->len++] = item;
    return 0;
}

static int hex4(const char *p, unsigned *out)
{
    unsigned v = 0;
    for (int i = 0; i < 4; i++) {
        char c = p[i];
        v <<= 4;
        if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
        else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') v |= (unsigned)(c - 'A' + 10);
        else return -1;
    }
    *out = v;
    return 0;
}

static void put_utf8(sbuf *b, unsigned cp)
{
    if (cp < 0x80) {
        sb_putc(b, (char)cp);
    } else if (cp < 0x800) {
        sb_putc(b, (char)(0xC0 | (cp >> 6)));
        sb_putc(b, (char)(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
        sb_putc(b, (char)(0xE0 | (cp >> 12)));
        sb_putc(b, (char)(0x80 | ((cp >> 6) & 0x3F)));
        sb_putc(b, (char)(0x80 | (cp & 0x3F)));
    } else {
        sb_putc(b, (char)(0xF0 | (cp >> 18)));
        sb_putc(b, (char)(0x80 | ((cp >> 12) & 0x3F)));
        sb_putc(b, (char)(0x80 | ((cp >> 6) & 0x3F)));
        sb_putc(b, (char)(0x80 | (cp & 0x3F)));
    }
}

static int parse_escape(parser *ps, sbuf *out)
{
    if (ps->p >= ps->end)
        return -1;
    char c = *ps->p++;
    const char *simple = "\"\\/bfnrt", *mapped = "\"\\/\b\f\n\r\t";
    const char *hit = strchr(simple, c);
    if (c && hit) {
        sb_putc(out, mapped[hit - simple]);
        return 0;
    }
    if (c != 'u' || ps->end - ps->p < 4)
        return -1;
    unsigned cp, lo;
    if (hex4(ps->p, &cp) != 0)
        return -1;
    ps->p += 4;
    if (cp >= 0xD800 && cp <= 0xDBFF) {
        if (ps->end - ps->p < 6 || ps->p[0] != '\\' || ps->p[1] != 'u' ||
            hex4(ps->p + 2, &lo) != 0 || lo < 0xDC00 || lo > 0xDFFF)
            return -1;
        ps->p += 6;
        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
    } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
        return -1;
    }
    if (cp == 0)
        return -1; /* embedded NUL would truncate C strings */
    put_utf8(out, cp);
    return 0;
}

static char *parse_string(parser *ps)
{
    sbuf out;
    sb_init(&out);
    if (sb_reserve(&out, 0) == 0)
        out.buf[0] = '\0';   /* an empty string never appends, so terminate now */
    ps->p++; /* opening quote */
    while (ps->p < ps->end && *ps->p != '"') {
        unsigned char c = (unsigned char)*ps->p++;
        if (c < 0x20) {
            ps->err = "control character in string";
            sb_free(&out);
            return NULL;
        }
        if (c == '\\') {
            if (parse_escape(ps, &out) != 0) {
                ps->err = "bad escape in string";
                sb_free(&out);
                return NULL;
            }
        } else {
            sb_putc(&out, (char)c);
        }
    }
    if (ps->p >= ps->end) {
        ps->err = "unterminated string";
        sb_free(&out);
        return NULL;
    }
    ps->p++;
    if (out.oom) {
        ps->err = "out of memory";
        sb_free(&out);
        return NULL;
    }
    return out.buf;
}

static json_value *parse_number(parser *ps)
{
    const char *s = ps->p;
    if (ps->p < ps->end && *ps->p == '-')
        ps->p++;
    if (ps->p >= ps->end || *ps->p < '0' || *ps->p > '9') {
        ps->err = "bad number";
        return NULL;
    }
    if (*ps->p == '0')
        ps->p++;
    else
        while (ps->p < ps->end && *ps->p >= '0' && *ps->p <= '9')
            ps->p++;
    if (ps->p < ps->end && *ps->p == '.') {
        ps->p++;
        if (ps->p >= ps->end || *ps->p < '0' || *ps->p > '9') {
            ps->err = "bad number";
            return NULL;
        }
        while (ps->p < ps->end && *ps->p >= '0' && *ps->p <= '9')
            ps->p++;
    }
    if (ps->p < ps->end && (*ps->p == 'e' || *ps->p == 'E')) {
        ps->p++;
        if (ps->p < ps->end && (*ps->p == '+' || *ps->p == '-'))
            ps->p++;
        if (ps->p >= ps->end || *ps->p < '0' || *ps->p > '9') {
            ps->err = "bad number";
            return NULL;
        }
        while (ps->p < ps->end && *ps->p >= '0' && *ps->p <= '9')
            ps->p++;
    }
    char tmp[64];
    size_t n = (size_t)(ps->p - s);
    if (n >= sizeof tmp) {
        ps->err = "number too long";
        return NULL;
    }
    memcpy(tmp, s, n);
    tmp[n] = '\0';
    json_value *v = new_value(ps, J_NUM);
    if (v)
        v->num = strtod(tmp, NULL);
    if (v && !isfinite(v->num)) {
        ps->err = "number out of range";
        free(v);
        return NULL;
    }
    return v;
}

static json_value *parse_container(parser *ps, int type)
{
    char close = type == J_OBJ ? '}' : ']';
    if (++ps->depth > JSON_MAX_DEPTH) {
        ps->err = "nesting too deep";
        return NULL;
    }
    json_value *v = new_value(ps, type);
    if (!v)
        return NULL;
    ps->p++;
    skip_ws(ps);
    if (ps->p < ps->end && *ps->p == close) {
        ps->p++;
        ps->depth--;
        return v;
    }
    for (;;) {
        char *key = NULL;
        skip_ws(ps);
        if (type == J_OBJ) {
            if (ps->p >= ps->end || *ps->p != '"') {
                ps->err = "expected key";
                break;
            }
            if (!(key = parse_string(ps)))
                break;
            skip_ws(ps);
            if (ps->p >= ps->end || *ps->p != ':') {
                ps->err = "expected ':'";
                free(key);
                break;
            }
            ps->p++;
        }
        json_value *item = parse_value(ps);
        if (!item || push_item(v, key, item) != 0) {
            if (item)
                ps->err = "out of memory";
            free(key);
            json_free(item);
            break;
        }
        skip_ws(ps);
        if (ps->p < ps->end && *ps->p == ',') {
            ps->p++;
            continue;
        }
        if (ps->p < ps->end && *ps->p == close) {
            ps->p++;
            ps->depth--;
            return v;
        }
        ps->err = type == J_OBJ ? "expected ',' or '}'" : "expected ',' or ']'";
        break;
    }
    json_free(v);
    return NULL;
}

static int match(parser *ps, const char *word)
{
    size_t n = strlen(word);
    if ((size_t)(ps->end - ps->p) < n || memcmp(ps->p, word, n) != 0)
        return 0;
    ps->p += n;
    return 1;
}

static json_value *parse_value(parser *ps)
{
    skip_ws(ps);
    if (ps->p >= ps->end) {
        ps->err = "unexpected end of input";
        return NULL;
    }
    char c = *ps->p;
    if (c == '{')
        return parse_container(ps, J_OBJ);
    if (c == '[')
        return parse_container(ps, J_ARR);
    if (c == '"') {
        char *s = parse_string(ps);
        json_value *v = s ? new_value(ps, J_STR) : NULL;
        if (v)
            v->str = s;
        else
            free(s);
        return v;
    }
    if (c == '-' || (c >= '0' && c <= '9'))
        return parse_number(ps);
    json_value *v = NULL;
    if (match(ps, "true") && (v = new_value(ps, J_BOOL)))
        v->boolean = 1;
    else if (match(ps, "false"))
        v = new_value(ps, J_BOOL);
    else if (match(ps, "null"))
        v = new_value(ps, J_NULL);
    else
        ps->err = "unexpected character";
    return v;
}

json_value *json_parse(const char *text, size_t len, char *err, size_t errlen)
{
    parser ps = { text, text + len, NULL, 0 };
    json_value *v = parse_value(&ps);
    if (v) {
        skip_ws(&ps);
        if (ps.p != ps.end) {
            ps.err = "trailing characters";
            json_free(v);
            v = NULL;
        }
    }
    if (!v && err)
        snprintf(err, errlen, "%s at offset %ld", ps.err ? ps.err : "parse error",
                 (long)(ps.p - text));
    return v;
}

void json_free(json_value *v)
{
    if (!v)
        return;
    for (int i = 0; i < v->len; i++) {
        json_free(v->items[i]);
        if (v->keys)
            free(v->keys[i]);
    }
    free(v->items);
    free(v->keys);
    free(v->str);
    free(v);
}

const json_value *json_get(const json_value *obj, const char *key)
{
    if (!obj || obj->type != J_OBJ)
        return NULL;
    for (int i = obj->len - 1; i >= 0; i--) /* last duplicate wins */
        if (strcmp(obj->keys[i], key) == 0)
            return obj->items[i];
    return NULL;
}

const char *json_get_str(const json_value *obj, const char *key)
{
    const json_value *v = json_get(obj, key);
    return v && v->type == J_STR ? v->str : NULL;
}

int json_get_num(const json_value *obj, const char *key, double *out)
{
    const json_value *v = json_get(obj, key);
    if (!v || v->type != J_NUM)
        return -1;
    *out = v->num;
    return 0;
}

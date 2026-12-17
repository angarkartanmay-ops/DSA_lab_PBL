#ifndef HTTP_H
#define HTTP_H

#include <signal.h>
#include <stddef.h>

#include "json.h"

#define HTTP_MAX_HEADER 8192
#define HTTP_MAX_BODY 65536
#define HTTP_MAX_TARGET 512
#define HTTP_MAX_FILE (2 * 1024 * 1024)
#define HTTP_TIMEOUT_SEC 3

typedef struct {
    char method[8];
    char path[HTTP_MAX_TARGET];
    char query[HTTP_MAX_TARGET];
    const char *body;
    size_t body_len;
} http_request;

typedef struct {
    int status;
    const char *content_type;
    sbuf body;
} http_response;

typedef void (*http_handler)(void *ctx, const http_request *req, http_response *res);

/* Parses one request from buf. Returns the bytes used when complete, 0 if
 * more input is needed, or a negated HTTP status (-400, -413, ...) on error. */
long http_parse(const char *buf, size_t len, http_request *req);

/* Maps a URL path to a relative file under the web root. Rejects traversal,
 * hidden files, encoded NULs and anything outside [A-Za-z0-9._/-]. */
int http_safe_path(const char *url_path, char *out, size_t outlen);

/* Value of name in a query string such as "a=1&b=2", or -1 if absent. */
int http_query_param(const char *query, const char *name, char *out, size_t outlen);

const char *http_status_text(int status);
void http_error(http_response *res, int status, const char *message);

int http_serve(const char *host, int port, const char *web_root,
               http_handler handler, void *ctx, volatile sig_atomic_t *stop);

#endif

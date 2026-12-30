#ifndef HTTP_H
#define HTTP_H

#include <signal.h>
#include <stddef.h>

#include "json.h"

#define HTTP_MAX_HEADER 8192
#define HTTP_MAX_BODY 65536
#define HTTP_MAX_TARGET 512
#define HTTP_MAX_FILE (2 * 1024 * 1024)
#define HTTP_TIMEOUT_SEC 3      /* of silence */
#define HTTP_DEADLINE_SEC 10    /* for a whole request, however it trickles in */
#define HTTP_MAX_CLIENTS 16
#define HTTP_MAX_NAME 256

typedef struct {
    char method[8];
    char path[HTTP_MAX_TARGET];
    char query[HTTP_MAX_TARGET];
    char host[HTTP_MAX_NAME];     /* Host header, "" if absent */
    char origin[HTTP_MAX_NAME];   /* Origin header, "" if absent */
    const char *body;
    size_t body_len;
} http_request;

typedef struct {
    int status;
    const char *content_type;
    sbuf body;
    char filename[64];         /* set to send the body as a download */
} http_response;

typedef void (*http_handler)(void *ctx, const http_request *req, http_response *res);

/* Parses one request from buf. Returns the bytes used when complete, 0 if
 * more input is needed, or a negated HTTP status (-400, -413, ...) on error. */
long http_parse(const char *buf, size_t len, http_request *req);

/* 0 for requests a browser is making on behalf of another site: any Origin
 * that is not this server, and, when listening on the loopback address, a
 * Host name that is not this machine (DNS rebinding). */
void http_set_public_host(const char *name);
int http_trusted(const http_request *req, int loopback);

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

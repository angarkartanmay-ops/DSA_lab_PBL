#include "http.h"

#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

const char *http_status_text(int status)
{
    switch (status) {
    case 200: return "OK";
    case 201: return "Created";
    case 400: return "Bad Request";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 408: return "Request Timeout";
    case 409: return "Conflict";
    case 413: return "Payload Too Large";
    case 414: return "URI Too Long";
    case 415: return "Unsupported Media Type";
    case 422: return "Unprocessable Entity";
    case 431: return "Request Header Fields Too Large";
    case 501: return "Not Implemented";
    case 505: return "HTTP Version Not Supported";
    default: return "Internal Server Error";
    }
}

void http_error(http_response *res, int status, const char *message)
{
    res->status = status;
    res->content_type = "application/json";
    res->body.len = 0;
    if (res->body.buf)
        res->body.buf[0] = '\0';
    sb_puts(&res->body, "{\"error\":");
    json_str(&res->body, message);
    sb_puts(&res->body, "}");
}

static const char *find_crlf2(const char *buf, size_t len)
{
    for (size_t i = 0; i + 3 < len; i++)
        if (buf[i] == '\r' && buf[i + 1] == '\n' && buf[i + 2] == '\r' && buf[i + 3] == '\n')
            return buf + i;
    return NULL;
}

static const char *find_eol(const char *p, const char *end)
{
    for (; p + 1 < end; p++)
        if (p[0] == '\r' && p[1] == '\n')
            return p;
    return end;
}

static int parse_request_line(const char *line, size_t len, http_request *req)
{
    const char *sp1 = memchr(line, ' ', len);
    if (!sp1 || sp1 == line || sp1 - line >= (long)sizeof req->method)
        return -400;
    const char *target = sp1 + 1;
    const char *sp2 = memchr(target, ' ', len - (size_t)(target - line));
    if (!sp2)
        return -400;
    size_t tlen = (size_t)(sp2 - target);
    const char *version = sp2 + 1;
    size_t vlen = len - (size_t)(version - line);
    if (vlen != 8 || memcmp(version, "HTTP/1.", 7) != 0)
        return -400;
    if (version[7] != '0' && version[7] != '1')
        return -505;
    for (const char *p = line; p < sp1; p++)
        if (*p < 'A' || *p > 'Z')
            return -400;
    if (tlen == 0 || target[0] != '/')
        return -400;
    if (tlen >= HTTP_MAX_TARGET)
        return -414;
    memcpy(req->method, line, (size_t)(sp1 - line));
    req->method[sp1 - line] = '\0';

    const char *q = memchr(target, '?', tlen);
    size_t plen = q ? (size_t)(q - target) : tlen;
    memcpy(req->path, target, plen);
    req->path[plen] = '\0';
    size_t qlen = q ? tlen - plen - 1 : 0;
    if (q)
        memcpy(req->query, q + 1, qlen);
    req->query[qlen] = '\0';
    for (size_t i = 0; i < tlen; i++)
        if ((unsigned char)target[i] <= 0x20 || target[i] == 0x7f)
            return -400;
    return 0;
}

long http_parse(const char *buf, size_t len, http_request *req)
{
    memset(req, 0, sizeof *req);
    const char *end = find_crlf2(buf, len < HTTP_MAX_HEADER ? len : HTTP_MAX_HEADER);
    if (!end)
        return len >= HTTP_MAX_HEADER ? -431 : 0;
    size_t head_len = (size_t)(end - buf);
    if (memchr(buf, '\0', head_len))
        return -400;

    const char *line = buf, *head_end = buf + head_len;
    const char *eol = find_eol(line, head_end);
    int rc = parse_request_line(line, (size_t)(eol - line), req);
    if (rc != 0)
        return rc;

    long content_length = -1;
    for (line = eol + 2; line < head_end; line = eol + 2) {
        eol = find_eol(line, head_end);
        const char *colon = memchr(line, ':', (size_t)(eol - line));
        if (!colon || colon == line)
            return -400;
        size_t nlen = (size_t)(colon - line);
        const char *v = colon + 1;
        while (v < eol && (*v == ' ' || *v == '\t'))
            v++;
        if (nlen == 14 && strncasecmp(line, "Content-Length", 14) == 0) {
            long n = 0;
            if (v == eol)
                return -400;
            for (const char *p = v; p < eol; p++) {
                if (*p == ' ' || *p == '\t')
                    break;
                if (*p < '0' || *p > '9')
                    return -400;
                if (n > HTTP_MAX_BODY)
                    return -413;
                n = n * 10 + (*p - '0');
            }
            if (n > HTTP_MAX_BODY)
                return -413;
            if (content_length >= 0 && content_length != n)
                return -400;
            content_length = n;
        } else if (nlen == 17 && strncasecmp(line, "Transfer-Encoding", 17) == 0) {
            return -501;
        }
    }
    if (content_length < 0)
        content_length = 0;
    size_t total = head_len + 4 + (size_t)content_length;
    if (len < total)
        return 0;
    req->body = buf + head_len + 4;
    req->body_len = (size_t)content_length;
    return (long)total;
}

static int hexval(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static int url_decode(const char *in, char *out, size_t outlen)
{
    size_t n = 0;
    for (; *in; in++) {
        int c = (unsigned char)*in;
        if (c == '%') {
            int hi = hexval(in[1]), lo = hi >= 0 ? hexval(in[2]) : -1;
            if (lo < 0)
                return -1;
            c = hi * 16 + lo;
            in += 2;
        } else if (c == '+') {
            c = ' ';
        }
        if (c == 0 || n + 1 >= outlen)
            return -1;
        out[n++] = (char)c;
    }
    out[n] = '\0';
    return 0;
}

int http_safe_path(const char *url_path, char *out, size_t outlen)
{
    char dec[HTTP_MAX_TARGET];
    if (url_decode(url_path, dec, sizeof dec) != 0 || dec[0] != '/')
        return -1;
    const char *rel = dec + 1;
    if (*rel == '\0')
        rel = "index.html";
    for (const char *p = rel; *p; p++) {
        char c = *p;
        int ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                 (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-' || c == '/';
        if (!ok)
            return -1;
        /* every segment must start with a normal character: no "..", no
         * hidden files, no empty segments */
        if ((p == rel || p[-1] == '/') && (c == '.' || c == '/'))
            return -1;
    }
    if (rel[strlen(rel) - 1] == '/' || strlen(rel) >= outlen)
        return -1;
    strcpy(out, rel);
    return 0;
}

int http_query_param(const char *query, const char *name, char *out, size_t outlen)
{
    size_t nlen = strlen(name);
    for (const char *p = query; p && *p;) {
        const char *amp = strchr(p, '&');
        size_t seg = amp ? (size_t)(amp - p) : strlen(p);
        if (seg > nlen && strncmp(p, name, nlen) == 0 && p[nlen] == '=') {
            char raw[HTTP_MAX_TARGET];
            size_t vlen = seg - nlen - 1;
            if (vlen >= sizeof raw)
                return -1;
            memcpy(raw, p + nlen + 1, vlen);
            raw[vlen] = '\0';
            return url_decode(raw, out, outlen);
        }
        p = amp ? amp + 1 : NULL;
    }
    return -1;
}

static const char *content_type_for(const char *path)
{
    const char *dot = strrchr(path, '.');
    if (!dot) return "application/octet-stream";
    if (strcmp(dot, ".html") == 0) return "text/html; charset=utf-8";
    if (strcmp(dot, ".css") == 0) return "text/css; charset=utf-8";
    if (strcmp(dot, ".js") == 0) return "text/javascript; charset=utf-8";
    if (strcmp(dot, ".json") == 0) return "application/json";
    if (strcmp(dot, ".svg") == 0) return "image/svg+xml";
    if (strcmp(dot, ".txt") == 0) return "text/plain; charset=utf-8";
    return "application/octet-stream";
}

static void serve_static(const char *root, const http_request *req, http_response *res)
{
    if (strcmp(req->method, "GET") != 0 && strcmp(req->method, "HEAD") != 0) {
        http_error(res, 405, "method not allowed");
        return;
    }
    char rel[256], full[512];
    if (http_safe_path(req->path, rel, sizeof rel) != 0) {
        http_error(res, 404, "not found");
        return;
    }
    snprintf(full, sizeof full, "%s/%s", root, rel);
    FILE *fp = fopen(full, "rb");
    long size = -1;
    if (fp && fseek(fp, 0, SEEK_END) == 0)
        size = ftell(fp);
    if (!fp || size < 0 || size > HTTP_MAX_FILE) {
        if (fp)
            fclose(fp);
        http_error(res, 404, "not found");
        return;
    }
    rewind(fp);
    res->body.len = 0;
    if (size > 0 && sb_reserve(&res->body, (size_t)size) == 0) {
        res->body.len = fread(res->body.buf, 1, (size_t)size, fp);
        res->body.buf[res->body.len] = '\0';
    }
    fclose(fp);
    res->status = 200;
    res->content_type = content_type_for(rel);
}

static int send_all(int fd, const char *p, size_t n)
{
    while (n > 0) {
        ssize_t w = write(fd, p, n);
        if (w < 0 && errno == EINTR)
            continue;
        if (w <= 0)
            return -1;
        p += w;
        n -= (size_t)w;
    }
    return 0;
}

static void send_response(int fd, const http_response *res, int head_only)
{
    char head[512];
    int n = snprintf(head, sizeof head,
                     "HTTP/1.1 %d %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\n"
                     "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n"
                     "Connection: close\r\n\r\n",
                     res->status, http_status_text(res->status),
                     res->content_type ? res->content_type : "application/json",
                     res->body.len);
    if (send_all(fd, head, (size_t)n) == 0 && !head_only && res->body.len)
        send_all(fd, res->body.buf, res->body.len);
}

static void handle_client(int fd, const char *root, http_handler handler, void *ctx)
{
    static char buf[HTTP_MAX_HEADER + HTTP_MAX_BODY + 1];
    size_t len = 0;
    long rc = 0;
    http_request req;
    http_response res = { 0, NULL, { NULL, 0, 0, 0 } };
    while (len < sizeof buf - 1) {
        ssize_t r = read(fd, buf + len, sizeof buf - 1 - len);
        if (r < 0 && errno == EINTR)
            continue;
        if (r < 0) {
            rc = len ? -408 : 1; /* timed out */
            break;
        }
        if (r == 0) {
            rc = len ? -400 : 1; /* closed mid-request: truncated */
            break;
        }
        len += (size_t)r;
        buf[len] = '\0';
        rc = http_parse(buf, len, &req);
        if (rc != 0)
            break;
    }
    if (rc == 1)
        return;
    if (rc == 0)
        rc = -413;
    if (rc < 0)
        http_error(&res, (int)-rc, http_status_text((int)-rc));
    else if (strncmp(req.path, "/api/", 5) == 0 || strcmp(req.path, "/api") == 0)
        handler(ctx, &req, &res);
    else
        serve_static(root, &req, &res);
    if (res.body.oom)
        http_error(&res, 500, "out of memory");
    send_response(fd, &res, rc > 0 && strcmp(req.method, "HEAD") == 0);
    sb_free(&res.body);
}

int http_serve(const char *host, int port, const char *web_root,
               http_handler handler, void *ctx, volatile sig_atomic_t *stop)
{
    int srv = socket(AF_INET, SOCK_STREAM, 0);
    if (srv < 0) {
        perror("socket");
        return -1;
    }
    int one = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((unsigned short)port);
    if (inet_pton(AF_INET, host, &addr.sin_addr) != 1 ||
        bind(srv, (struct sockaddr *)&addr, sizeof addr) != 0 || listen(srv, 32) != 0) {
        perror("bind");
        close(srv);
        return -1;
    }
    printf("Listening on http://%s:%d\n", host, port);
    fflush(stdout);
    while (!*stop) {
        int fd = accept(srv, NULL, NULL);
        if (fd < 0) {
            if (errno == EINTR)
                continue;
            perror("accept");
            break;
        }
        struct timeval tv = { HTTP_TIMEOUT_SEC, 0 };
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);
        handle_client(fd, web_root, handler, ctx);
        close(fd);
    }
    close(srv);
    return 0;
}

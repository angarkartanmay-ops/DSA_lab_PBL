#ifndef REGISTRY_H
#define REGISTRY_H

#include "graph.h"
#include "hash.h"
#include "heap.h"
#include "list.h"
#include "stack.h"
#include "tree.h"
#include "trie.h"

#define MAX_CREDITS 22
#define CAPACITY_MAX 300
#define LOG_CAP 300
#define MISSING_MAX 8
#define MAX_TERMS 8
#define NAME_MAX_CHARS 47    /* characters, not bytes */
#define TITLE_MAX_CHARS 63

/* Day bits for a weekly slot. */
enum { DAY_MON = 1, DAY_TUE = 2, DAY_WED = 4, DAY_THU = 8, DAY_FRI = 16 };

enum {
    R_OK = 0,
    R_NO_STUDENT, R_NO_COURSE,
    R_COMPLETED,       /* already passed it */
    R_ENROLLED,        /* already has a seat */
    R_WAITING,         /* already on its waitlist */
    R_PREREQ,          /* missing prerequisites */
    R_CLASH,           /* timetable overlaps an enrolled course */
    R_CREDITS,         /* would go above MAX_CREDITS */
    R_NOT_REGISTERED,  /* drop of something not held */
    R_CYCLE, R_SELF, R_EXISTS, R_NO_EDGE,
    R_NO_UNDO, R_CAPACITY,
    R_INVALID,         /* a field is missing or out of range */
    R_DUPLICATE,       /* id or code already in use */
    R_DEPENDENTS,      /* other passed or current courses rely on it */
    R_NOT_PASSED,
    R_TERM,            /* term outside 1..MAX_TERMS */
    R_PLAN,            /* the change would break the semester plan */
    R_NOT_PLANNED,
    R_NOMEM
};

typedef struct {
    heap_node hn;      /* key = (5 - year) * 1e9 + request sequence */
    int student;
} wait_entry;

typedef struct {
    char code[12];
    char title[TITLE_MAX_CHARS * 4 + 4];   /* UTF-8 */
    int credits, capacity;
    int days, start, len;   /* bitmask of days, start hour, length in hours */
    int enrolled;
    ix_heap waitlist;       /* seniority first, then earliest request */
} course;

typedef struct {
    char id[16];
    char name[NAME_MAX_CHARS * 4 + 4];     /* UTF-8 */
    int year;
    int active;             /* 0 once removed; the slot is kept so indices stay valid */
    unsigned char *done;    /* done[c]: passed course c */
    unsigned char *plan;    /* plan[c]: future term 1..MAX_TERMS, 0 if not planned */
    list courses;           /* enrolled course indices + 1, in order added */
    int credits;
} student;

typedef struct {
    long seq;
    char kind[16];
    char text[360];
} log_entry;

typedef struct {
    int add;            /* 1: prerequisite was added, 0: removed */
    int course, req;
} curriculum_edit;

typedef struct {
    course *c;
    int nc, cap_c;
    student *s;
    int ns, cap_s;
    hash_table course_index, student_index;   /* code / id -> index + 1 */
    tree_node *catalog;                       /* AVL: code -> index */
    trie_node *search;                        /* words of code and title */
    dag g;
    int_stack undo;                           /* indices into edits */
    curriculum_edit *edits;
    int nedits, cap_edits;
    list log;
    long log_seq, wait_seq;
    char detail[200];                         /* explains the last refusal, if set */
} registry;

typedef struct {
    int code;            /* R_OK on success, else the reason */
    int waitlisted;      /* on success: 0 enrolled, 1 waitlisted */
    int position;        /* waitlist position, 1-based */
    int clash;           /* course index for R_CLASH */
    int missing[MISSING_MAX], nmissing;
} reg_result;

typedef struct {
    int code;
    int was_waiting;     /* left a waitlist rather than a seat */
    int promoted;        /* student index that got the seat, or -1 */
    int skipped[8], skip_reason[8], nskipped;
} drop_result;

typedef struct {
    const char *code, *title;
    int credits, capacity, days, start, len;
} course_spec;

int registry_init(registry *r);
void registry_free(registry *r);
/* Loads courses (C), prerequisites (P), students (S) and seed requests (E). */
int registry_load(registry *r, const char *path, char *err, size_t errlen);

/* Replaces r with the contents of path (activity log empty). On failure r is
 * left exactly as it was. */
int registry_reload(registry *r, const char *path, char *err, size_t errlen);

int registry_course(const registry *r, const char *code);
/* Index of an active student, or -1. */
int registry_student(const registry *r, const char *id);

/* id may be NULL for an automatic one. passed lists course indices; every
 * prerequisite of a passed course must be passed too. */
int registry_add_student(registry *r, const char *id, const char *name, int year,
                         const int *passed, int npassed, int *out);
/* Releases every seat and waitlist place (seats go to the waitlist). */
int registry_remove_student(registry *r, int s, int *promoted);
int registry_set_passed(registry *r, int s, int c, int passed);
int registry_add_course(registry *r, const course_spec *spec, int *out);
int registry_parse_days(const char *s);

/* Checks every rule without changing anything. R_OK means a seat or a
 * waitlist place would be granted. */
int registry_check(const registry *r, int s, int c, reg_result *out);
int registry_register(registry *r, int s, int c, reg_result *out);
int registry_drop(registry *r, int s, int c, drop_result *out);
int registry_set_capacity(registry *r, int c, int capacity, int *promoted);

int registry_add_prereq(registry *r, int c, int req);
int registry_remove_prereq(registry *r, int c, int req);
int registry_undo(registry *r, curriculum_edit *undone);

int registry_is_enrolled(const registry *r, int s, int c);
/* 1-based waitlist position of s in c, or 0. */
int registry_wait_position(const registry *r, int s, int c);
/* Waitlist of c in priority order; returns the count written. */
int registry_waitlist(const registry *r, int c, int *out, int max);
/* Matches every token of the query as a word prefix; ids ascending. */
int registry_search(const registry *r, const char *query, int *out, int max);

int slots_clash(const course *a, const course *b);
const char *registry_strerror(int code);
void days_text(int days, char *buf, size_t n);
void registry_log(registry *r, const char *kind, const char *fmt, ...);

#endif

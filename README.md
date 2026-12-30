# CourseFlow

Course registration and semester planning for a B.Tech Computer Science
department. Add students and courses, record what each student has passed, and
lay out their future terms on a board that refuses impossible moves. It enforces
prerequisites, timetable clashes and a 22-credit limit, keeps seniority-first
waitlists that fill automatically when a seat frees up, plans each student's
remaining semesters from the prerequisite graph, and lets the department edit
that graph without ever creating a cycle. A single C program does all of it
and serves the page at `http://localhost:8110`: a short landing page that links straight to the app (`/app.html`).

The page opens on an overview that charts every seat in every course. Any time,
"Export data" downloads the students, courses or registrations as CSV, or
everything as JSON, and prints one student's semester plan.

Plain C11 with only the C and POSIX standard libraries. The page is HTML, CSS
and JavaScript with no build step and nothing loaded from the network; its one
font, Anek Latin (SIL Open Font License), is served from `web/fonts/`.

## Build and run

```
make            # build/courseflow
make run        # serve on port 8110 (PORT=9000 make run to change)
make test       # unit tests
make asan       # unit tests under AddressSanitizer and UBSan, plus build/asan/courseflow
make bench      # AVL vs plain BST, trie vs scan, in the terminal
make clean
```

On Windows, build and run inside WSL: `make CC=gcc run` (run `make clean` first if
`build/` holds binaries from another machine), then open the page in any browser.

Leak check on macOS: `leaks --atExit -- ./build/tests`.
With the server running, `tests/api_test.sh` checks every endpoint, including
rule violations, malformed requests, path traversal, cross-site requests and
the exports.

## Data structures

| Need | Structure |
| --- | --- |
| Catalog in code order, department ranges | AVL tree keyed by course code |
| Search as you type | trie over every word of code and title |
| Prerequisites, semester plans, cycle check | directed acyclic graph; Kahn's algorithm with a queue; depth-first search with a stack |
| Waitlists, seniority first | indexed binary heap per course (key = year rank, then request order) |
| Student and course lookup by id | hash tables |
| A student's courses this term | singly linked list (insert, delete, traverse) |
| Undo of curriculum edits | stack |
| Activity log | linked list, last 300 entries |
| Auto-planner | a heap of ready courses per term, longest dependent chain first |

Data lives in memory: added students, courses and plans are lost when the
server stops or the data is reset.

## Rules

A registration is checked in this order: student and course exist, not
already passed, not already enrolled or waiting, every direct prerequisite
passed, no overlap with an enrolled course's slot, total credits at most 22.
If the course is full the student joins its waitlist. When a seat frees up
(drop or capacity increase), the waitlist is served in order; anyone who can no
longer take the course (a new clash or the credit limit) is removed and
reported instead of blocking the line.

## Semester plan

A plan assigns remaining courses to future terms 1 to 8. A course needs every
prerequisite passed, being taken now, or planned in an earlier term; two courses
in one term may not overlap; a term holds at most 22 credits. A change that would
create a new problem is refused with the reason. "Plan all courses" rebuilds the
plan greedily under a chosen credit limit; it is a heuristic and does not
guarantee the fewest possible terms.

## Catalog file

`data/catalog.txt`, fields separated by `|`:

| Record | Fields |
| --- | --- |
| `C` | code, title, credits, capacity, days (`MTWRF`), start hour, hours |
| `P` | course, prerequisite |
| `S` | student id, name, year (1-4), passed courses separated by commas |
| `E` | student id, course: a registration request applied at load |

## API

JSON in and out. Errors return `{"error": "..."}` with a 4xx status;
registration errors also carry `reason`, `missing` and `clash`.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/courses?q=&dept=CS&year=3` | | courses in code order (`q` uses the trie) |
| GET | `/api/courses/{code}` | | course, what it opens, all prerequisites, roster, waitlist |
| POST | `/api/courses/{code}/capacity` | `{"capacity":6}` | seats set; waitlist promoted |
| GET | `/api/students?q=` | | students with credits and waitlist counts |
| GET | `/api/students/{id}` | | record, courses this term, waitlist positions, plan, progress, eligible courses |
| POST | `/api/students` | `{"name":"..","year":2,"id":"optional","completed":["CS101"]}` | 201 with the profile |
| POST | `/api/students/{id}/remove` | | student removed; seats go to waitlists |
| POST | `/api/students/{id}/completed` | `{"course":"CS101","passed":true}` | profile |
| POST | `/api/students/{id}/plan` | `{"action":"place","course":"CS201","term":2}`; also `remove`, `clear`, or `auto` with `maxCredits` | profile |
| POST | `/api/courses` | `{"code":"CS408","title":"..","credits":3,"capacity":30,"days":"MW","start":14,"hours":1,"prereqs":["CS302"]}` | 201 with the course |
| GET | `/api/summary` | | counts of students, courses, seats and waiting |
| POST | `/api/check` | `{"student":"23CS016","course":"CS201"}` | dry run of the rules |
| POST | `/api/register` | same | `{"status":"enrolled"\|"waitlisted","position":n}` |
| POST | `/api/drop` | same | seat or waitlist place released, who was promoted or skipped |
| GET | `/api/graph` | | courses with levels, prerequisite edges, `canUndo` |
| POST | `/api/prereqs` | `{"course":"CS404","requires":"CS301","action":"add"}` | graph; cycles refused |
| POST | `/api/undo` | | graph after undoing the last curriculum edit |
| GET | `/api/log` | | recent activity, newest first |
| POST | `/api/reset` | | reloads the catalog file |
| GET | `/api/benchmark?max=8000` | | tree and search timings; `max` is 4000, 8000 or 16000 |
| GET | `/api/export/students.csv` | | download: one row per student |
| GET | `/api/export/courses.csv` | | download: the catalog with seats and prerequisites |
| GET | `/api/export/registrations.csv` | | download: one row per student and course |
| GET | `/api/export/courseflow.json` | | download: courses, students and activity log |

The server handles one request at a time, listens on 127.0.0.1, limits headers
to 8 KB and bodies to 64 KB, and drops a client after 3 seconds of silence (10
seconds for a whole request). A connection that sends nothing does not delay the
others. Requests that a browser makes for another website are refused: a foreign
`Origin`, or, on 127.0.0.1, a `Host` name that is not this machine. Start with
`--host 0.0.0.0` to accept other names.

Student names may be up to 47 characters and course titles up to 63, in any
script (UTF-8). CSV cells that a spreadsheet would run as a formula are prefixed
with `'`. "Reset all data" keeps the running data if the catalog file cannot be
read.

## Layout

```
src/     hash, heap, list, queue, stack, tree (AVL/BST), trie, graph, registry, plan, bench, json, http, export, main
tests/   unit tests, fixtures, api_test.sh
data/    catalog.txt
web/     index.html (landing page), app.html, style.css, landing.css, app.js, motion.js, theme.js, favicon.svg, fonts/
```

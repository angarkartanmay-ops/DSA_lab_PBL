# CourseFlow

Course registration and semester planning on the real B.E. curriculum of RV
College of Engineering (RVCE), Bengaluru. It shows each program's scheme tables
and syllabus (units, labs, outcomes, books), registers students for the current
semester, and lays out their future terms on a board that refuses impossible
moves. It enforces programs, choose-one electives, semesters, prerequisites,
timetable clashes and a 22-credit limit, keeps seniority-first waitlists that
fill automatically when a seat frees up, and lets the department edit the
prerequisite graph without ever creating a cycle. A single C program does all of
it and serves the page at `http://localhost:8110`: a short landing page that
links straight to the app (`/app.html`).

This is a student project, not an official RVCE site.

## What is real and what is not

| From RVCE's published books | Made up for this project |
| --- | --- |
| programs, scheme tables, course codes and titles, L-T-P credits, elective groups, syllabus text | seats, weekly slots, students and their records |
| | prerequisite links: the books state none, so these are our reading of the syllabus |

| Program | Semesters | Scheme | Source |
| --- | --- | --- | --- |
| all 13 listed B.E. programs (AS BT CD CH CI CS CV CY EC EE ET IM ME) | I and II | 2025 | [first-year book, updated 16-10-2025](https://oldback.rvce.edu.in/sites/default/files/First%20year%20scheme%20&%20syllabus%20updated%20as%20on%2016-10-2025_compressed.pdf) |
| CS, CD, CI, CY | III and IV | 2025 | their second-year books, 2026, from the [scheme and syllabus page](https://rvce.edu.in/academics_and_examinations/rvce_scheme_syllabus/) |
| CS22: Computer Science, final year | VII and VIII | **2022** | [CS IV-year book](https://rvce.edu.in/wp-content/uploads/2026/02/6.CS-IV-year.pdf) |

CS22 is a separate program so that the two schemes never mix. Semesters V and VI
and the second year of the other nine programs are not included.

The page opens on an overview that charts every seat in every course. Any time,
"Export data" downloads the students, class lists, courses or registrations as
CSV, or everything as JSON, and prints one student's semester plan.

## Working with many students

- **Filters** on Students: branch, year, section, course (taking it, waiting,
  passed, or able to register now) and status (on a waitlist, no course yet,
  courses left from earlier semesters), combined with the search and a sort
  order. The list on screen can be exported or registered for a course.
- **Sections**: divides a branch and year, or every class at once, into a number
  of sections or by the most students per section. *Alphabetical* puts the first
  names in A; *random* shuffles, and gives a draw number that repeats the same
  shuffle for the same students; *balanced* gives every section a similar mix of credits passed. Sizes
  differ by at most one. Students can be moved by hand, the last change can be
  undone, and attendance sheets print one section to a page.
- **Import** adds students from a CSV file or rows pasted from a spreadsheet. A
  preview names every row that would be skipped and why. The students file
  from "Export data" can be read back: records and sections return, but
  registrations, waitlists and plans do not.
- **Register together** puts a section, a filtered list or everyone eligible into
  a course, after a preview of who gets a seat, who waits and who cannot.
- **Needs attention** on Overview counts students who are waiting, without a
  course, behind or in no section, and offers the seats that clear a waitlist.

All data is in memory: restarting the server or "Reset all data" loads the
catalog file again, so export what should be kept.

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
Two scripts check the HTTP API against a running server, each with its own test
catalog. `api_test.sh` covers every endpoint, malformed requests, path
traversal, cross-site requests and the exports; `api_programs_test.sh` covers
programs, semesters, electives, filters, sections and import.

```
./build/courseflow --port 8151 --data tests/data/department.txt   # then
bash tests/api_test.sh http://127.0.0.1:8151
./build/courseflow --port 8152 --data tests/data/programs.txt     # then
bash tests/api_programs_test.sh http://127.0.0.1:8152
```

## Data structures

| Need | Structure |
| --- | --- |
| Catalog in code order, department ranges | AVL tree keyed by course code |
| Search as you type | trie over every word of code and title |
| Prerequisites, semester plans, cycle check | directed acyclic graph; Kahn's algorithm with a queue; depth-first search with a stack |
| Waitlists, seniority first | indexed binary heap per course (key = year rank, then request order) |
| Student and course lookup by id | hash tables |
| Sorted lists, alphabetical sections | merge sort, bottom-up and stable |
| Random sections | Fisher-Yates shuffle with a seed |
| Balanced sections | sort by credits passed, then deal A to C and back C to A |
| A student's courses this term | singly linked list (insert, delete, traverse) |
| Undo of curriculum edits | stack |
| Activity log | linked list, last 300 entries |
| Auto-planner | a heap of ready courses per term, longest dependent chain first |

Data lives in memory: added students, courses and plans are lost when the
server stops or the data is reset.

## Rules

A registration is checked in this order: student and course exist, not
already passed, not already enrolled or waiting, part of the student's program,
no other option of the same choose-one row (or the same subject under its other
code), offered in the student's current semester or a repeat of an earlier one of
the same parity, every direct prerequisite passed, no overlap with an enrolled course's slot, total credits at most 22.
If the course is full the student joins its waitlist. When a seat frees up
(drop or capacity increase), the waitlist is served in order; anyone who can no
longer take the course (a new clash or the credit limit) is removed and
reported instead of blocking the line.

## Semester plan

A plan assigns remaining courses to future terms 1 to 8. A course needs every
prerequisite passed, being taken now, or planned in an earlier term; two courses
in one term may not overlap; a term holds at most 22 credits; and a course only
fits a term that falls in its semester, or a later odd or even one like it. A change that would
create a new problem is refused with the reason. "Plan all courses" rebuilds the
plan greedily under a chosen credit limit; it is a heuristic and does not
guarantee the fewest possible terms.

## Catalog file

`data/catalog.txt`, fields separated by `|`:

| Record | Fields |
| --- | --- |
| `T` | parity running now: 1 odd semesters, 2 even |
| `G` | program, name, stream, scheme year, cycle in semester I, cycle in semester II |
| `C` | code, title, credits, capacity, days (`MTWRF`), start hour, hours |
| `X` | course, semester, L, T, P credits |
| `R` | program, semester, row number, row title, options separated by commas (one: compulsory) |
| `P` | course, prerequisite |
| `S` | student id, name, year (1-4), passed courses separated by commas, program, section (optional letter) |
| `E` | student id, course: a registration request applied at load |

## API

JSON in and out. Errors return `{"error": "..."}` with a 4xx status;
registration errors also carry `reason`, `missing` and `clash`.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/api/courses?q=&dept=CS&semester=3&program=CS` | | courses in code order (`q` uses the trie) |
| GET | `/api/courses/{code}` | | course, what it opens, all prerequisites, roster, waitlist |
| POST | `/api/courses/{code}/capacity` | `{"capacity":6}` | seats set; waitlist promoted |
| GET | `/api/programs` | | programs with their semester tables |
| GET | `/api/students?q=&program=CS&year=1&section=A&course=CS233AI&with=enrolled&status=idle&sort=name` | | students with credits, section and waitlist counts. `section`: a letter or `none`; `with`: `enrolled`, `waiting`, `passed`, `eligible`; `status`: `waiting`, `idle`, `backlog`; `sort`: `name`, `id`, `credits`, `passed` |
| GET | `/api/students/{id}` | | record, courses this term, waitlist positions, plan, progress, eligible courses |
| POST | `/api/students` | `{"name":"..","year":1,"program":"CS","id":"optional","completed":["MA211TC"]}` | 201 with the profile |
| POST | `/api/students/{id}/section` | `{"section":"B"}`, `""` for none | profile |
| GET | `/api/sections` | | every branch and year with its sections, `canUndo` |
| POST | `/api/sections` | `{"action":"make","program":"CS","year":1,"method":"alphabetical","sections":3}`; `method` may be `random` (optional `draw`) or `balanced`, `size` may replace `sections`; also `clear` and `undo` | the same, with the draw number |
| POST | `/api/import` | `{"csv":"name,program,year\n..","dryRun":true}` | rows added, and why others were skipped |
| POST | `/api/register-all` | `{"course":"CS233AI","filter":{"program":"CS","section":"A"},"dryRun":true}` | how many got a seat, wait or were refused, by reason |
| GET | `/api/attention` | | how many students wait, have no course, have a backlog or no section |
| POST | `/api/students/{id}/remove` | | student removed; seats go to waitlists |
| POST | `/api/students/{id}/completed` | `{"course":"MA211TC","passed":true}` | profile |
| POST | `/api/students/{id}/plan` | `{"action":"place","course":"CS233AI","term":2}`; also `remove`, `clear`, or `auto` with `maxCredits` | profile |
| POST | `/api/courses` | `{"code":"CS250TA","title":"..","credits":3,"capacity":30,"days":"MW","start":14,"hours":1,"semester":4,"prereqs":["CS233AI"]}` | 201 with the course |
| GET | `/api/summary` | | counts of students, courses, seats and waiting |
| POST | `/api/check` | `{"student":"1RV26CS001","course":"MA211TC"}` | dry run of the rules |
| POST | `/api/register` | same | `{"status":"enrolled"\|"waitlisted","position":n}` |
| POST | `/api/drop` | same | seat or waitlist place released, who was promoted or skipped |
| GET | `/api/graph` | | courses with levels, prerequisite edges, `canUndo` |
| POST | `/api/prereqs` | `{"course":"CD343AI","requires":"CS233AI","action":"add"}` | graph; cycles refused |
| POST | `/api/undo` | | graph after undoing the last curriculum edit |
| GET | `/api/log` | | recent activity, newest first |
| POST | `/api/reset` | | reloads the catalog file |
| GET | `/api/benchmark?max=8000` | | tree and search timings; `max` is 4000, 8000 or 16000 |
| GET | `/api/export/students.csv` | | download: one row per student; takes the filters of `/api/students`, as the next two do |
| GET | `/api/export/sections.csv` | | download: class lists with roll numbers |
| GET | `/api/export/registrations.csv` | | download: one row per student and course |
| GET | `/api/export/courses.csv` | | download: the catalog with seats and prerequisites |
| GET | `/api/export/courseflow.json` | | download: courses, students and activity log |

The server handles one request at a time, listens on 127.0.0.1, limits headers
to 8 KB and bodies to 64 KB, and drops a client after 3 seconds of silence (10
seconds for a whole request). A connection that sends nothing does not delay the
others. Requests that a browser makes for another website are refused: a foreign
`Origin`, or, on 127.0.0.1, a `Host` name that is not this machine. Start with
`--host 0.0.0.0` to accept other names.

Student names may be up to 47 characters and course titles up to 95, in any
script (UTF-8). CSV cells that a spreadsheet would run as a formula are prefixed
with `'`. "Reset all data" keeps the running data if the catalog file cannot be
read.

## Layout

```
src/     hash, heap, list, queue, stack, tree (AVL/BST), trie, graph, sort, registry, roster, import, plan, bench, json, http, export, main
tests/   unit tests, fixtures, api_test.sh, api_programs_test.sh
tools/   extract_syllabus.py: builds web/syllabus.json from the text of the books
data/    catalog.txt
web/     index.html (landing page), app.html, style.css, landing.css, app.js, motion.js, theme.js, syllabus.json, favicon.svg, fonts/
```

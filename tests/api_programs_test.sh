#!/bin/bash
# Programs, semesters and choose-one rows over HTTP. Start the server with
#   ./build/courseflow --data tests/data/programs.txt
# then: ./tests/api_programs_test.sh [base-url]
BASE=${1:-http://127.0.0.1:8110}
pass=0
fail=0

expect() {
    if [ "$1" = "$2" ]; then
        pass=$((pass + 1))
    else
        fail=$((fail + 1))
        echo "FAIL $3: want $1, got $2"
    fi
}

post() {
    curl -s -w ' %{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "$2" "$BASE$1"
}

status() { awk '{print $NF}'; }
has() { grep -q -- "$1" && echo yes || echo no; }
count() { grep -o '"code"' | wc -l | tr -d ' '; }

curl -s -X POST "$BASE/api/reset" > /dev/null
programs=$(curl -s "$BASE/api/programs")
expect yes "$(echo "$programs" | has '"code":"CS","name":"Computer Science","stream":"Computer stream","scheme":"2025","students":2,"credits":22')" "program"
expect yes "$(echo "$programs" | has '"no":2,"credits":3,"title":"Science choice I","options":\["ES113A","ES113B"\]')" "choose-one row"
expect 3 "$(curl -s "$BASE/api/courses?program=ME" | count)" "courses of a program"
expect 3 "$(curl -s "$BASE/api/courses?semester=2" | count)" "courses of a semester"
expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/courses?program=XX")" "unknown program filter"
expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/courses?semester=9")" "bad semester filter"
expect yes "$(curl -s "$BASE/api/courses/MA111" | has '"semester":1,"ltp":\[3,1,0\].*"programs":\["CS","ME"\]')" "course detail"

expect yes "$(post /api/register '{"student":"1RV26CS001","course":"ME114"}' | has '"reason":"program".* 422')" "other program"
expect yes "$(post /api/register '{"student":"1RV26CS001","course":"ES113B"}' | has 'already has ES113A.*"reason":"choice".* 409')" "second choice"
expect yes "$(post /api/register '{"student":"1RV26CS001","course":"MA121"}' | has '"reason":"semester".* 422')" "wrong semester"
expect yes "$(post /api/register '{"student":"1RV25CS001","course":"CS233"}' | has '"status":"enrolled"')" "own semester"

expect 422 "$(post /api/students '{"name":"X","year":1}' | status)" "program required"
expect 422 "$(post /api/students '{"name":"X","year":1,"program":"ZZ"}' | status)" "unknown program"
added=$(post /api/students '{"name":"New Student","year":1,"program":"ME"}')
expect yes "$(echo "$added" | has '"id":"1RV26ME002".*"program":"ME","programName":"Mechanical","semester":1')" "automatic id"
expect yes "$(echo "$added" | has '"nextSemester":2')" "next semester"
expect 422 "$(post /api/students/1RV26ME002/plan '{"action":"place","course":"ME114","term":1}' | status)" "plan in the wrong semester"
expect 200 "$(post /api/students/1RV26ME002/plan '{"action":"auto","maxCredits":22}' | status)" "auto plan"
expect 201 "$(post /api/courses '{"code":"CS150ABC","title":"Open","credits":0,"capacity":5,"days":"F","start":17,"hours":1,"semester":1}' | status)" "long course code"
expect 422 "$(post /api/courses '{"code":"CS151","title":"Open","credits":1,"capacity":5,"days":"F","start":17,"hours":1,"semester":9}' | status)" "bad semester"
expect yes "$(curl -s "$BASE/api/export/students.csv" | has '^1RV26CS001,Asha,1,CS,,1,7,')" "students export"


# filters
curl -s -X POST "$BASE/api/reset" > /dev/null
ids() { curl -s "$BASE/api/students?$1" | grep -o '"id"' | wc -l | tr -d ' '; }
expect 3 "$(ids '')" "no filter"
expect 1 "$(ids 'program=CS&year=1')" "branch and year"
expect 2 "$(ids 'course=MA111&with=enrolled')" "course"
expect 1 "$(ids 'status=waiting')" "status"
expect 3 "$(ids 'program=&year=&section=&course=')" "empty filters"
for bad in program=XX year=7 section=5 course=XX with=x status=x sort=x; do
    expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/students?$bad")" "filter $bad"
done
expect '1RV25CS001' "$(curl -s "$BASE/api/students?sort=id" | grep -o '1RV[0-9A-Z]*' | head -1)" "sort"

# import
csv='{"csv":"name,program,year\nKavya,CS,1\nBhanu,CS,1\nDivya,CS,1\nNobody,ZZ,1\n","dryRun":true}'
expect yes "$(post /api/import "$csv" | has '"rows":4,"added":3,"failed":1,"errors":\[{"line":5,"name":"Nobody"')" "import preview"
expect 3 "$(ids '')" "the preview adds nobody"
expect 200 "$(post /api/import "${csv/true/false}" | status)" "import"
expect 6 "$(ids '')" "imported"
expect 422 "$(post /api/import '{"csv":"a,b\n1,2"}' | status)" "no usable columns"
expect 422 "$(post /api/import '{}' | status)" "no file"

# sections
make='{"action":"make","program":"CS","year":1,"method":"alphabetical","sections":2}'
expect yes "$(post /api/sections "$make" | has '"program":"CS","year":1,"students":4,"unassigned":0,"sections":\[{"name":"A","students":2},{"name":"B","students":2}\].*"canUndo":true')" "divide"
expect "Asha Bhanu" "$(curl -s "$BASE/api/students?program=CS&section=A&sort=name" | grep -o '"name":"[A-Za-z]*"' | cut -d'"' -f4 | xargs)" "first names in A"
expect 2 "$(ids section=none)" "without a section"
expect yes "$(post /api/sections '{"action":"make","program":"CS","year":1,"method":"random","size":3,"draw":77}' | has '"draw":77}')" "random draw"
expect 422 "$(post /api/sections '{"action":"make","program":"CS","year":1,"method":"random","sections":9}' | status)" "too many sections"
expect 422 "$(post /api/sections '{"action":"make","program":"CS","year":1,"method":"random"}' | status)" "no number"
expect 422 "$(post /api/sections '{"action":"make","program":"CS","year":1,"method":"magic","sections":1}' | status)" "unknown method"
expect 422 "$(post /api/sections '{"action":"make","program":"Q","method":"random","sections":1}' | status)" "unknown branch"
expect 422 "$(post /api/sections '{"action":"explode"}' | status)" "unknown action"
expect yes "$(post /api/sections '{"action":"undo"}' | has '"sections":\[{"name":"A","students":2}')" "undo"
expect 409 "$(post /api/sections '{"action":"undo"}' | status)" "undo is one step"
expect yes "$(post /api/students/1RV26CS001/section '{"section":"D"}' | has '"section":"D"')" "move a student"
expect 422 "$(post /api/students/1RV26CS001/section '{"section":"DD"}' | status)" "bad section"
expect yes "$(curl -s "$BASE/api/export/sections.csv?program=CS" | has '^CS,1,D,1,1RV26CS001,Asha')" "class list"
expect 1 "$(curl -s -D - -o /dev/null "$BASE/api/export/students.csv?program=CS&year=1&section=D" | grep -c 'courseflow-students-CS-year1-D-')" "file name of a filtered export"
expect 422 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/export/students.csv?program=XX")" "bad export filter"
expect yes "$(post /api/sections '{"action":"clear"}' | has '"unassigned":4,"sections":\[\]')" "clear"

# one request for many students
all='{"course":"ES113A","filter":{"program":"CS"},"dryRun":true}'
expect yes "$(post /api/register-all "$all" | has '"matched":5,"enrolled":3,"waitlisted":0,"refused":2')" "registration preview"
expect yes "$(curl -s "$BASE/api/courses/ES113A" | has '"enrolled":1')" "the preview registers nobody"
expect yes "$(post /api/register-all "${all/true/false}" | has '"enrolled":3')" "register everybody"
expect 422 "$(post /api/register-all '{"course":"ES113A"}' | status)" "filter required"
expect 422 "$(post /api/register-all '{"course":"ES113A","filter":{"progam":"CS"}}' | status)" "misspelt filter"
expect 404 "$(post /api/register-all '{"course":"XX","filter":{}}' | status)" "unknown course"
expect yes "$(curl -s "$BASE/api/attention" | has '^{"waiting":1,"idle":0,"backlog":1,"unsectioned":6}$')" "attention"

curl -s -X POST "$BASE/api/reset" > /dev/null
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]

' ****************  header  ****************
DEFINT A-Z
DIM names(3) AS STRING, score(3)
FOR i = 1 TO 3
  READ names(i), score(i)
NEXT i
total& = 0
FOR i = 1 TO 3: total& = total& + score(i): NEXT
PRINT "Total:"; total&; "Average:"; total& / 3
DATA Ann, 90, "Bo B", 85
DATA Cy, 77
best = 1
FOR i = 2 TO UBOUND(score)
  IF score(i) > score(best) THEN best = i
NEXT
PRINT names(best); " wins"
FOR i = 1 TO 5
  FOR j = 1 TO 5
    IF j > i THEN EXIT FOR
    PRINT "*";
  NEXT j
  PRINT
NEXT i
SELECT CASE names(1)
CASE "A" TO "B"
  PRINT "A..B"
CASE "Zed", "Ann"
  PRINT "listed"
END SELECT
n = 10
a = 0: b = 1
DO WHILE n > 0
  t = a + b: a = b: b = t
  n = n - 1
LOOP
PRINT a; b
x! = 7.5
y# = 2.25#
PRINT x! / y#; x! \ 2; x! MOD 3; -x!; ABS(-y#)
PRINT INT(-x!); FIX(-x!); CINT(x!); CLNG(-x!)
GOSUB 100
PRINT "back"
END
100 PRINT "in sub": RETURN

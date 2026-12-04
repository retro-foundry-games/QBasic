DECLARE SUB s (n%)
DECLARE FUNCTION f$ (a$())
DIM SHARED g(3) AS STRING
DIM m(2) AS INTEGER
g(1) = "x": g(2) = "y"
PRINT f$(g())
s 3
CALL s(2)
PRINT cnt; z
IF f$(g()) = "xy" THEN PRINT "ok"
FOR i = 1 TO 2: PRINT f$(g()); : NEXT: PRINT
z = 1: bump z: PRINT z
bump (z): PRINT z
GOSUB l1: END
l1: PRINT "gosub": RETURN
SUB bump (v)
 v = v + 1
END SUB
FUNCTION f$ (a$())
 FOR i = LBOUND(a$) TO UBOUND(a$): r$ = r$ + a$(i): NEXT
 f$ = r$
END FUNCTION
SUB s (n%)
 DIM loc1(n%)
 STATIC count
 count = count + 1
 IF n% > 0 THEN s n% - 1
 PRINT n%; UBOUND(loc1); count
END SUB

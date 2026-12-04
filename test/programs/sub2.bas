DEFINT A-Z
DECLARE FUNCTION fact& (n)
DECLARE SUB fill (a(), n)
TYPE rec
  v AS INTEGER
  s AS STRING * 3
END TYPE
DECLARE SUB mod1 (r AS rec)
COMMON SHARED g
DIM a(5), r AS rec
g = 10
fill a(), 5
FOR i = 1 TO 5: PRINT a(i);: NEXT: PRINT
PRINT fact&(6)
r.v = 1
mod1 r
PRINT r.v; r.s
mod1 r
x = 3
CALL byval1((x), x + 0)
PRINT x
SUB byval1 (a, b)
a = 100: b = 100
END SUB
FUNCTION fact& (n)
IF n <= 1 THEN
  fact& = 1
ELSE
  fact& = n * fact&(n - 1)
END IF
END FUNCTION
SUB fill (a(), n)
SHARED g
FOR i = 1 TO n: a(i) = i * g: NEXT
PRINT UBOUND(a)
EXIT SUB
PRINT "not"
END SUB
SUB mod1 (r AS rec)
r.v = r.v + 1
r.s = "abcd"
END SUB

COMMON a, b$
a = 5: b$ = "pass"
OPEN "n.bas" FOR OUTPUT AS #1
PRINT #1, "COMMON x, y$"
PRINT #1, "PRINT x; y$"
CLOSE
CHAIN "n.bas"
PRINT "not reached"

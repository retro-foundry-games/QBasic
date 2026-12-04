ON ERROR GOTO h
CALL a
PRINT "after"
x% = 40000
PRINT x%
y = SQR(-1): PRINT "next stmt"
PRINT "p1"; 1 / 0; "p2"
n = 0
PRINT 10 \ n
PRINT "n="; n
ERROR 100
END
h: PRINT ERR;
IF ERR = 11 AND n = 0 THEN n = 2: RESUME
RESUME NEXT
SUB a
  PRINT "in a"
  ERROR 7
  PRINT "back in a"
END SUB

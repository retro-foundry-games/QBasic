OPEN "d.bin" FOR BINARY AS #1
a$ = "HELLO": PUT #1, 1, a$
n% = 258: PUT #1, , n%
PRINT LOF(1); SEEK(1); LOC(1)
b$ = SPACE$(3): GET #1, 2, b$
PRINT b$; SEEK(1); LOC(1)
CLOSE #1
OPEN "r.dat" FOR RANDOM AS #2 LEN = 8
FIELD #2, 8 AS f$
LSET f$ = "abc"
PUT #2, 3
PRINT LOC(2); SEEK(2); EOF(2)
CLOSE
OPEN "t.txt" FOR OUTPUT AS #3
PRINT #3, 1; 2, 3; TAB(40); "x"
PRINT #3, SPC(5); "y";
PRINT #3, "z"
WRITE #3, "end", 42
CLOSE #3
OPEN "t.txt" FOR INPUT AS #3
WHILE NOT EOF(3)
  LINE INPUT #3, q$
  PRINT "<"; q$; ">"
WEND
CLOSE
OPEN "t.txt" FOR INPUT AS #1
INPUT #1, a, b, c$
PRINT a; b; c$
PRINT INPUT$(4, #1)
CLOSE
KILL "t.txt"
OPEN "t.txt" FOR INPUT AS #1
PRINT "unreachable"

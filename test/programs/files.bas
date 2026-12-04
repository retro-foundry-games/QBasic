OPEN "o.txt" FOR OUTPUT AS #1
PRINT #1, "a"; 1, "b"
WRITE #1, 1.5, "q,r", -3
PRINT #1, "line three"
CLOSE #1
OPEN "o.txt" FOR APPEND AS #2
PRINT #2, "four"
PRINT LOF(2)
CLOSE
OPEN "o.txt" FOR INPUT AS #1
LINE INPUT #1, a$: PRINT "["; a$; "]"
INPUT #1, n, s$, m: PRINT n; s$; m
DO WHILE NOT EOF(1): LINE INPUT #1, a$: PRINT a$: LOOP
CLOSE #1
OPEN "o.txt" FOR INPUT AS #1: PRINT LOF(1); LOC(1); FREEFILE; FILEATTR(1, 1)
CLOSE
KILL "o.txt"

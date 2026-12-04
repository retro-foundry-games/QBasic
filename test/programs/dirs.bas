MKDIR "sub"
CHDIR "sub"
OPEN "f.txt" FOR OUTPUT AS #1: PRINT #1, "in sub": CLOSE
CHDIR ".."
OPEN "sub\f.txt" FOR INPUT AS #1: LINE INPUT #1, a$: PRINT a$: CLOSE
KILL "sub\f.txt"
RMDIR "sub"
ON ERROR GOTO h
CHDIR "nodir"
MKDIR "x\y"
OPEN "zz" FOR INPUT AS #1
KILL "zz"
END
h: PRINT ERR: RESUME NEXT

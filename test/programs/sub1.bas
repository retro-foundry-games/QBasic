DECLARE SUB show (a%, b$)
DECLARE FUNCTION twice! (x!)
DECLARE SUB noargs ()
DIM SHARED total AS INTEGER
n% = 5: s$ = "hi"
show n%, s$
CALL show((n%), "lit")
noargs
CALL noargs
PRINT n%; s$; twice!(4); twice(n% + .5)
PRINT total
END

SUB noargs
  STATIC count
  count = count + 1
  total = total + count
  PRINT "noargs"; count
END SUB

SUB show (a%, b$)
  PRINT a%; b$
  a% = a% + 1
  b$ = b$ + "!"
END SUB

FUNCTION twice! (x!)
  twice! = x! * 2
END FUNCTION

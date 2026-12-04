SCREEN 12
WINDOW (-10, -10)-(10, 10)
CIRCLE (0, 0), 7, 15
CIRCLE (2.5, -3.5), 2.25, 1
CIRCLE STEP(4, 4), 3, 8, 1, 4
CIRCLE (-5, 5), 4, 1, -.5, -2, .5
CIRCLE (5, 5), 3.3, 1, , , 2
PSET (0, 0), 1
PSET STEP(.5, .5), 1
LINE STEP(1, 1)-STEP(2.5, -3.5), 1, B
PAINT STEP(-1, 1), 15, 1
WINDOW (0, 0)-(100, 7)
CIRCLE (50, 3.5), 20, 1
LINE (10, 1)-(90, 6), 1, B
PSET (50, 3.5), 15
CIRCLE STEP(25, 1), 10, 1, 0, 3
WINDOW SCREEN (-1.5, -1)-(2.5, 3)
CIRCLE (.5, 1), 1.3, 1
CIRCLE STEP(.5, .5), .7, 15, 2, 5, 1.5
LINE (-1, 0)-STEP(2, 2), 1
PSET (.5, 1), 1
VIEW (20, 10)-(200, 150), , 1
WINDOW (-3, -7)-(13, 9)
CIRCLE (5, 1), 6, 1
LINE (-3, -7)-STEP(8, 8), 1, B
DIM a%(500)
GET (0, 0)-STEP(2, 2), a%
PUT (6, 6), a%, PSET
DRAW "BM50,50 R20 D20"
PSET STEP(1, 1), 1
DO: LOOP

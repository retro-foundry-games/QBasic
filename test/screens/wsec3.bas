SCREEN 1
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

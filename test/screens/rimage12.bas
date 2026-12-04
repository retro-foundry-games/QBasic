SCREEN 12
DIM a&(2000)
CIRCLE (40, 30), 25, 15
LINE (10, 5)-(70, 55), 8
PAINT (40, 20), 1, 15
GET (13, 12)-(13, 12), a&
PUT (101, 70), a&, PSET
PUT (103, 100), a&
PUT (105, 120), a&, PRESET
REM
GET (17, 12)-(23, 20), a&
PUT (151, 71), a&, PSET
PUT (153, 100), a&
PUT (155, 120), a&, PRESET
REM
GET (22, 12)-(29, 16), a&
PUT (201, 72), a&, PSET
PUT (203, 100), a&
PUT (205, 120), a&, PRESET
REM
GET (31, 12)-(39, 23), a&
PUT (251, 73), a&, PSET
PUT (253, 100), a&
PUT (255, 120), a&, PRESET
REM
GET (15, 12)-(47, 28), a&
PUT (301, 74), a&, PSET
PUT (303, 100), a&
PUT (305, 120), a&, PRESET
REM
DO: LOOP

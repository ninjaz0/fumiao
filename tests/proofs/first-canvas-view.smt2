; The oversized-board branch of firstCanvasView, in screen coordinates.
(set-logic QF_LRA)
(define-fun min2 ((a Real) (b Real)) Real (ite (< a b) a b))
(define-fun max2 ((a Real) (b Real)) Real (ite (> a b) a b))
(declare-const width Real)
(declare-const height Real)
(define-fun phone () Bool (<= width 760))
(define-fun left () Real (ite phone 64.0 96.0))
(define-fun right () Real (- width (ite phone 12.0 32.0)))
(define-fun top () Real (ite phone 112.0 88.0))
(define-fun bottom () Real (- height (ite phone 96.0 88.0)))
(assert (and (>= (- right left) 80) (>= (- bottom top) 80)))
(define-fun x () Real (ite phone left (min2 200 (- right 40))))
(define-fun y () Real (ite phone top (min2 140 (- bottom 32))))

; If the proposed corner shows a node, use that node as the witness. Otherwise
; the code places the first displayed node at (x,y), so its displacement is zero.
(declare-const shows-node Bool)
(declare-const dx Real)
(declare-const dy Real)
(assert (and (>= dx 0) (>= dy 0)))
(assert (=> shows-node (and (<= (+ x dx) (- right 40)) (<= (+ y dy) (- bottom 32)))))
(define-fun nx () Real (+ x (ite shows-node dx 0.0)))
(define-fun ny () Real (+ y (ite shows-node dy 0.0)))

; Saved nodes are at least 160 by 100. This branch uses zoom >= 0.45.
(declare-const w Real)
(declare-const h Real)
(assert (and (>= w 72) (>= h 45)))
(assert (or (< (- (min2 (+ nx w) right) (max2 nx left)) 40)
            (< (- (min2 (+ ny h) bottom) (max2 ny top)) 32)))
(check-sat)

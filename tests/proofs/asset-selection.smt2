; Cardinalities of the unique keys in one Library render. A refresh can hide
; selected records that remain valid and continue to occupy selection slots.
(set-logic QF_LIA)
(declare-const cap Int)
(declare-const hidden Int)
(declare-const visible Int)
(declare-const selected Int)
(assert (and (> cap 0) (>= hidden 0) (>= visible 0)
             (<= 0 selected visible) (<= (+ hidden selected) cap)))

(define-fun checked ((s Int)) Bool
  (and (> s 0) (or (= s visible) (= (+ hidden s) cap))))
; Set union preserves existing keys first. Slicing at the limit keeps at
; most (cap - hidden - s) of the remaining (visible - s) visible keys.
(define-fun toggle ((s Int)) Int
  (ite (checked s) 0
       (+ s (ite (< (- visible s) (- cap hidden s))
                 (- visible s) (- cap hidden s)))))
(define-fun reachable () Int (ite (< visible (- cap hidden)) visible (- cap hidden)))

(assert (or
  (distinct (checked selected) (and (> reachable 0) (= selected reachable)))
  (< (toggle selected) 0)
  (> (toggle selected) reachable)
  (and (not (checked selected))
       (or (distinct (toggle selected) reachable)
           (distinct (toggle (toggle selected)) 0)))))
(check-sat)

; A generated ID is the first 40 bits of a UUID, rendered as sh_ plus ten hex digits.
; Original and preferred markers outside that range cannot collide with a draw.
(set-logic ALL)
(define-sort Id () (_ BitVec 40))
(define-sort IdSet () (Array Id Bool))
(define-fun union ((a IdSet) (b IdSet)) IdSet ((_ map or) a b))

(define-fun emits ((reserved IdSet) (draw Id)) Bool
  (not (select reserved draw)))
(define-fun after-draw ((reserved IdSet) (draw Id)) IdSet
  (ite (emits reserved draw) (store reserved draw true) reserved))

; Existing markers and preferred IDs are collected before the line walk.
; `earlier` starts empty and records only draws that produced markers.
(declare-const existing IdSet)
(declare-const preferred IdSet)
(declare-const earlier IdSet)
(declare-const reserved IdSet)
(declare-const draw Id)
(assert (= reserved (union (union existing preferred) earlier)))
(check-sat)

; An emitted draw cannot alias a protected marker or any earlier allocation.
; The updated set still represents all three sources on the next attempt.
(define-fun next () IdSet (after-draw reserved draw))
(define-fun earlier-next () IdSet
  (ite (emits reserved draw) (store earlier draw true) earlier))
(push)
(assert (or (and (emits reserved draw)
                 (or (select existing draw) (select preferred draw)
                     (select earlier draw) (emits next draw)))
            (distinct next (union (union existing preferred) earlier-next))))
(check-sat)
(pop)

; The old stamper emitted both projected IDs on two unmarked lines.
(define-fun uuid-a () (_ BitVec 128) #x01020304ab0040008000000000000001)
(define-fun uuid-b () (_ BitVec 128) #x01020304ab1140008000000000000002)
(define-fun first-id () Id ((_ extract 127 88) uuid-a))
(define-fun second-id () Id ((_ extract 127 88) uuid-b))
(push)
(assert (and (distinct uuid-a uuid-b) (= first-id second-id)))
(check-sat)
(pop)

; In an unmarked draft the first draw is accepted, the matching second
; draw is rejected, and the next available prefix is accepted.
(define-fun empty () IdSet ((as const IdSet) false))
(define-fun after-first () IdSet (after-draw empty first-id))
(define-fun after-second () IdSet (after-draw after-first second-id))
(assert (not (and (emits empty first-id)
                  (not (emits after-first second-id))
                  (emits after-second #x05060708cd))))
(check-sat)

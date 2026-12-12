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
(push)
(assert (not (and (emits empty first-id)
                  (not (emits after-first second-id))
                  (emits after-second #x05060708cd))))
(check-sat)
(pop)

; Canvas IDs are opaque keys, including IDs outside the UUID prefix format.
; An owner is 0 for an unowned ID, -1 for a shared ID, or a positive video key.
; The current video key is 0 when the binding plan has no video for the row.
(declare-sort ShotId 0)
(define-sort ShotIdSet () (Array ShotId Bool))
(declare-const owners (Array ShotId Int))
(declare-const video Int)
(declare-const assigned ShotIdSet)
(declare-const canvas-reserved ShotIdSet)
(declare-const has-requested Bool)
(declare-const requested ShotId)
(declare-const has-previous Bool)
(declare-const previous ShotId)
(declare-const drawn ShotId)
(assert (>= video 0))
(assert (= ((_ map or) assigned canvas-reserved) canvas-reserved))
(assert (=> has-requested (select canvas-reserved requested)))
(assert (=> has-previous
            (and (> video 0) (select canvas-reserved previous)
                 (or (= (select owners previous) video) (= (select owners previous) -1)))))
(assert (=> (distinct (select owners drawn) 0) (select canvas-reserved drawn)))

(define-fun can-assign ((present Bool) (id ShotId)) Bool
  (and present (not (select assigned id))
       (or (= (select owners id) 0) (= (select owners id) video))))
(define-fun keep-requested () Bool
  (can-assign has-requested requested))
(define-fun keep-previous () Bool
  (can-assign has-previous previous))
(define-fun use-draw () Bool
  (not (or keep-requested keep-previous)))
(assert (=> use-draw (not (select canvas-reserved drawn))))
(define-fun chosen () ShotId
  (ite keep-requested requested (ite keep-previous previous drawn)))
(define-fun next-assigned () ShotIdSet (store assigned chosen true))
(define-fun next-reserved () ShotIdSet
  (ite use-draw (store canvas-reserved drawn true) canvas-reserved))

; A matched video can accept a fresh explicit marker.
(push)
(assert (and has-requested has-previous (distinct requested previous)
             (= (select owners requested) 0) (not (select assigned requested))
             (= chosen requested)))
(check-sat)
(pop)

; The previous allocator could accept another video's unassigned ID.
; For the same inputs, the new allocator keeps the current video's prior ID.
(push)
(assert (and has-requested (not (select assigned requested))
             (> (select owners requested) 0) (distinct (select owners requested) video)
             has-previous (= (select owners previous) video)
             (not (select assigned previous))))
(check-sat)
(assert (distinct chosen previous))
(check-sat)
(pop)

; A selected legacy holder can draw a new ID when its old ID is shared.
(push)
(assert (and has-previous (= (select owners previous) -1)
             (= requested previous) has-requested use-draw))
(check-sat)
(pop)

; One step cannot use another video's ID, a shared ID, or an ID already
; assigned in this pass. A draw also avoids every reservation.
(push)
(assert (or (select assigned chosen)
            (and (distinct (select owners chosen) 0)
                 (distinct (select owners chosen) video))
            (and use-draw (select canvas-reserved chosen))
            (distinct ((_ map or) next-assigned next-reserved) next-reserved)))
(check-sat)
(pop)

; At writeback, chosen is one arbitrary selected row. Another row is
; either unselected or has a distinct ID from the same allocation pass.
(declare-datatype Marker ((absent) (marked (marker-id ShotId))))
(declare-const synced ShotIdSet)
(declare-const other-old Marker)
(declare-const other-new Marker)
(assert (select synced chosen))
(assert (distinct other-new (marked chosen)))
(assert (=> ((_ is marked) other-new) (select synced (marker-id other-new))))
(define-fun write-back ((old Marker) (new Marker)) Marker
  (ite (= old new) old
    (ite (and (= new absent) (or (= old absent) (not (select synced (marker-id old)))))
      old new)))

; The old pre-stamped marker can still identify a different, untouched video.
(push)
(assert (and has-requested has-previous (= requested previous)
             (= (select owners previous) -1) use-draw (distinct previous chosen)
             (= other-old (marked previous)) (= other-new absent)))
(check-sat)
(pop)

; A second write with the same assignment is stable. Unrelated markers survive.
(declare-const prior Marker)
(define-fun saved () Marker (write-back prior (marked chosen)))
(define-fun sibling () Marker (write-back other-old other-new))
(assert (or (distinct saved (marked chosen))
            (= sibling saved)
            (distinct (write-back sibling other-new) sibling)
            (and (= other-new absent) ((_ is marked) other-old)
                 (not (select synced (marker-id other-old))) (distinct sibling other-old))))
(check-sat)

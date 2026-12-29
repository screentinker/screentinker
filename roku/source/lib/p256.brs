' P-256 signature checking (ECDSA, SHA-256, raw r||s). Checking only: no secrets, so nothing here hides its timing.
'
' A Roku has RSA and hashing built in, but no elliptic curves. Numbers are 10 limbs of 26 bits in LongIntegers, in
' Montgomery form with R = 2^260, so no sum of products reaches 2^63. Nothing is ever negative, and the top is taken
' off with \ and not >>: the simulator shifts only 32 bits, and a real Roku is not documented.
'   ST_FpMul / ST_FpSqr   straight-line on purpose: loops and array reads cost more than the sums. Result < 2p.
'   ST_FpSub              adds 32p first, folds the top bits back. Result < 1.01p, limbs of 26 bits.
' ⚠️ SLOW BY DESIGN OF THE PLATFORM: Task threads only, never the render thread.

function ST_FpMul(a as object, b as object) as object
    a0 = a[0] : a1 = a[1] : a2 = a[2] : a3 = a[3] : a4 = a[4] : a5 = a[5] : a6 = a[6] : a7 = a[7] : a8 = a[8] : a9 = a[9]
    b0 = b[0] : b1 = b[1] : b2 = b[2] : b3 = b[3] : b4 = b[4] : b5 = b[5] : b6 = b[6] : b7 = b[7] : b8 = b[8] : b9 = b[9]
    c0 = a0 * b0
    c1 = a0 * b1 + a1 * b0
    c2 = a0 * b2 + a1 * b1 + a2 * b0
    c3 = a0 * b3 + a1 * b2 + a2 * b1 + a3 * b0
    c4 = a0 * b4 + a1 * b3 + a2 * b2 + a3 * b1 + a4 * b0
    c5 = a0 * b5 + a1 * b4 + a2 * b3 + a3 * b2 + a4 * b1 + a5 * b0
    c6 = a0 * b6 + a1 * b5 + a2 * b4 + a3 * b3 + a4 * b2 + a5 * b1 + a6 * b0
    c7 = a0 * b7 + a1 * b6 + a2 * b5 + a3 * b4 + a4 * b3 + a5 * b2 + a6 * b1 + a7 * b0
    c8 = a0 * b8 + a1 * b7 + a2 * b6 + a3 * b5 + a4 * b4 + a5 * b3 + a6 * b2 + a7 * b1 + a8 * b0
    c9 = a0 * b9 + a1 * b8 + a2 * b7 + a3 * b6 + a4 * b5 + a5 * b4 + a6 * b3 + a7 * b2 + a8 * b1 + a9 * b0
    c10 = a1 * b9 + a2 * b8 + a3 * b7 + a4 * b6 + a5 * b5 + a6 * b4 + a7 * b3 + a8 * b2 + a9 * b1
    c11 = a2 * b9 + a3 * b8 + a4 * b7 + a5 * b6 + a6 * b5 + a7 * b4 + a8 * b3 + a9 * b2
    c12 = a3 * b9 + a4 * b8 + a5 * b7 + a6 * b6 + a7 * b5 + a8 * b4 + a9 * b3
    c13 = a4 * b9 + a5 * b8 + a6 * b7 + a7 * b6 + a8 * b5 + a9 * b4
    c14 = a5 * b9 + a6 * b8 + a7 * b7 + a8 * b6 + a9 * b5
    c15 = a6 * b9 + a7 * b8 + a8 * b7 + a9 * b6
    c16 = a7 * b9 + a8 * b8 + a9 * b7
    c17 = a8 * b9 + a9 * b8
    c18 = a9 * b9
    c19 = 0&
    u = c0 AND 67108863& : c1 = c1 + (c0 \ 67108864&) : c3 = c3 + u * 262144& : c7 = c7 + u * 1024& : c8 = c8 + u * 67043328& : c9 = c9 + u * 4194303&
    u = c1 AND 67108863& : c2 = c2 + (c1 \ 67108864&) : c4 = c4 + u * 262144& : c8 = c8 + u * 1024& : c9 = c9 + u * 67043328& : c10 = c10 + u * 4194303&
    u = c2 AND 67108863& : c3 = c3 + (c2 \ 67108864&) : c5 = c5 + u * 262144& : c9 = c9 + u * 1024& : c10 = c10 + u * 67043328& : c11 = c11 + u * 4194303&
    u = c3 AND 67108863& : c4 = c4 + (c3 \ 67108864&) : c6 = c6 + u * 262144& : c10 = c10 + u * 1024& : c11 = c11 + u * 67043328& : c12 = c12 + u * 4194303&
    u = c4 AND 67108863& : c5 = c5 + (c4 \ 67108864&) : c7 = c7 + u * 262144& : c11 = c11 + u * 1024& : c12 = c12 + u * 67043328& : c13 = c13 + u * 4194303&
    u = c5 AND 67108863& : c6 = c6 + (c5 \ 67108864&) : c8 = c8 + u * 262144& : c12 = c12 + u * 1024& : c13 = c13 + u * 67043328& : c14 = c14 + u * 4194303&
    u = c6 AND 67108863& : c7 = c7 + (c6 \ 67108864&) : c9 = c9 + u * 262144& : c13 = c13 + u * 1024& : c14 = c14 + u * 67043328& : c15 = c15 + u * 4194303&
    u = c7 AND 67108863& : c8 = c8 + (c7 \ 67108864&) : c10 = c10 + u * 262144& : c14 = c14 + u * 1024& : c15 = c15 + u * 67043328& : c16 = c16 + u * 4194303&
    u = c8 AND 67108863& : c9 = c9 + (c8 \ 67108864&) : c11 = c11 + u * 262144& : c15 = c15 + u * 1024& : c16 = c16 + u * 67043328& : c17 = c17 + u * 4194303&
    u = c9 AND 67108863& : c10 = c10 + (c9 \ 67108864&) : c12 = c12 + u * 262144& : c16 = c16 + u * 1024& : c17 = c17 + u * 67043328& : c18 = c18 + u * 4194303&
    c11 = c11 + (c10 \ 67108864&) : c10 = c10 AND 67108863&
    c12 = c12 + (c11 \ 67108864&) : c11 = c11 AND 67108863&
    c13 = c13 + (c12 \ 67108864&) : c12 = c12 AND 67108863&
    c14 = c14 + (c13 \ 67108864&) : c13 = c13 AND 67108863&
    c15 = c15 + (c14 \ 67108864&) : c14 = c14 AND 67108863&
    c16 = c16 + (c15 \ 67108864&) : c15 = c15 AND 67108863&
    c17 = c17 + (c16 \ 67108864&) : c16 = c16 AND 67108863&
    c18 = c18 + (c17 \ 67108864&) : c17 = c17 AND 67108863&
    c19 = c19 + (c18 \ 67108864&) : c18 = c18 AND 67108863&
    return [c10, c11, c12, c13, c14, c15, c16, c17, c18, c19]
end function

function ST_FpSqr(a as object) as object
    a0 = a[0] : a1 = a[1] : a2 = a[2] : a3 = a[3] : a4 = a[4] : a5 = a[5] : a6 = a[6] : a7 = a[7] : a8 = a[8] : a9 = a[9]
    d0 = a0 + a0 : d1 = a1 + a1 : d2 = a2 + a2 : d3 = a3 + a3 : d4 = a4 + a4 : d5 = a5 + a5 : d6 = a6 + a6 : d7 = a7 + a7 : d8 = a8 + a8
    c0 = a0 * a0
    c1 = d0 * a1
    c2 = d0 * a2 + a1 * a1
    c3 = d0 * a3 + d1 * a2
    c4 = d0 * a4 + d1 * a3 + a2 * a2
    c5 = d0 * a5 + d1 * a4 + d2 * a3
    c6 = d0 * a6 + d1 * a5 + d2 * a4 + a3 * a3
    c7 = d0 * a7 + d1 * a6 + d2 * a5 + d3 * a4
    c8 = d0 * a8 + d1 * a7 + d2 * a6 + d3 * a5 + a4 * a4
    c9 = d0 * a9 + d1 * a8 + d2 * a7 + d3 * a6 + d4 * a5
    c10 = d1 * a9 + d2 * a8 + d3 * a7 + d4 * a6 + a5 * a5
    c11 = d2 * a9 + d3 * a8 + d4 * a7 + d5 * a6
    c12 = d3 * a9 + d4 * a8 + d5 * a7 + a6 * a6
    c13 = d4 * a9 + d5 * a8 + d6 * a7
    c14 = d5 * a9 + d6 * a8 + a7 * a7
    c15 = d6 * a9 + d7 * a8
    c16 = d7 * a9 + a8 * a8
    c17 = d8 * a9
    c18 = a9 * a9
    c19 = 0&
    u = c0 AND 67108863& : c1 = c1 + (c0 \ 67108864&) : c3 = c3 + u * 262144& : c7 = c7 + u * 1024& : c8 = c8 + u * 67043328& : c9 = c9 + u * 4194303&
    u = c1 AND 67108863& : c2 = c2 + (c1 \ 67108864&) : c4 = c4 + u * 262144& : c8 = c8 + u * 1024& : c9 = c9 + u * 67043328& : c10 = c10 + u * 4194303&
    u = c2 AND 67108863& : c3 = c3 + (c2 \ 67108864&) : c5 = c5 + u * 262144& : c9 = c9 + u * 1024& : c10 = c10 + u * 67043328& : c11 = c11 + u * 4194303&
    u = c3 AND 67108863& : c4 = c4 + (c3 \ 67108864&) : c6 = c6 + u * 262144& : c10 = c10 + u * 1024& : c11 = c11 + u * 67043328& : c12 = c12 + u * 4194303&
    u = c4 AND 67108863& : c5 = c5 + (c4 \ 67108864&) : c7 = c7 + u * 262144& : c11 = c11 + u * 1024& : c12 = c12 + u * 67043328& : c13 = c13 + u * 4194303&
    u = c5 AND 67108863& : c6 = c6 + (c5 \ 67108864&) : c8 = c8 + u * 262144& : c12 = c12 + u * 1024& : c13 = c13 + u * 67043328& : c14 = c14 + u * 4194303&
    u = c6 AND 67108863& : c7 = c7 + (c6 \ 67108864&) : c9 = c9 + u * 262144& : c13 = c13 + u * 1024& : c14 = c14 + u * 67043328& : c15 = c15 + u * 4194303&
    u = c7 AND 67108863& : c8 = c8 + (c7 \ 67108864&) : c10 = c10 + u * 262144& : c14 = c14 + u * 1024& : c15 = c15 + u * 67043328& : c16 = c16 + u * 4194303&
    u = c8 AND 67108863& : c9 = c9 + (c8 \ 67108864&) : c11 = c11 + u * 262144& : c15 = c15 + u * 1024& : c16 = c16 + u * 67043328& : c17 = c17 + u * 4194303&
    u = c9 AND 67108863& : c10 = c10 + (c9 \ 67108864&) : c12 = c12 + u * 262144& : c16 = c16 + u * 1024& : c17 = c17 + u * 67043328& : c18 = c18 + u * 4194303&
    c11 = c11 + (c10 \ 67108864&) : c10 = c10 AND 67108863&
    c12 = c12 + (c11 \ 67108864&) : c11 = c11 AND 67108863&
    c13 = c13 + (c12 \ 67108864&) : c12 = c12 AND 67108863&
    c14 = c14 + (c13 \ 67108864&) : c13 = c13 AND 67108863&
    c15 = c15 + (c14 \ 67108864&) : c14 = c14 AND 67108863&
    c16 = c16 + (c15 \ 67108864&) : c15 = c15 AND 67108863&
    c17 = c17 + (c16 \ 67108864&) : c16 = c16 AND 67108863&
    c18 = c18 + (c17 \ 67108864&) : c17 = c17 AND 67108863&
    c19 = c19 + (c18 \ 67108864&) : c18 = c18 AND 67108863&
    return [c10, c11, c12, c13, c14, c15, c16, c17, c18, c19]
end function

function ST_FpSub(a as object, b as object) as object
    r0 = a[0] + 3221225440& - b[0] : r1 = a[1] + 3221225424& - b[1] : r2 = a[2] + 3221225424& - b[2] : r3 = a[3] + 1082130384& - b[3] : r4 = a[4] + 1073741808& - b[4]
    r5 = a[5] + 1073741808& - b[5] : r6 = a[6] + 1073741808& - b[6] : r7 = a[7] + 1073774576& - b[7] : r8 = a[8] + 3219128304& - b[8] : r9 = a[9] + 134217680& - b[9]
    h = r9 \ 4194304& : r9 = r9 - h * 4194304& : r0 = r0 + h : r3 = r3 - h * 262144& : r7 = r7 - h * 1024& : r8 = r8 + h * 65536&
    r1 = r1 + (r0 \ 67108864&) : r0 = r0 AND 67108863&
    r2 = r2 + (r1 \ 67108864&) : r1 = r1 AND 67108863&
    r3 = r3 + (r2 \ 67108864&) : r2 = r2 AND 67108863&
    r4 = r4 + (r3 \ 67108864&) : r3 = r3 AND 67108863&
    r5 = r5 + (r4 \ 67108864&) : r4 = r4 AND 67108863&
    r6 = r6 + (r5 \ 67108864&) : r5 = r5 AND 67108863&
    r7 = r7 + (r6 \ 67108864&) : r6 = r6 AND 67108863&
    r8 = r8 + (r7 \ 67108864&) : r7 = r7 AND 67108863&
    r9 = r9 + (r8 \ 67108864&) : r8 = r8 AND 67108863&
    return [r0, r1, r2, r3, r4, r5, r6, r7, r8, r9]
end function

function ST_FpAdd(a as object, b as object) as object
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3], a[4] + b[4], a[5] + b[5], a[6] + b[6], a[7] + b[7], a[8] + b[8], a[9] + b[9]]
end function

function ST_FpTimes(a as object, k as longinteger) as object
    return [a[0] * k, a[1] * k, a[2] * k, a[3] * k, a[4] * k, a[5] * k, a[6] * k, a[7] * k, a[8] * k, a[9] * k]
end function

' The same product modulo the group order n, whose limbs have no pattern to use.
function ST_FnMul(a as object, b as object) as object
    b0 = b[0] : b1 = b[1] : b2 = b[2] : b3 = b[3] : b4 = b[4] : b5 = b[5] : b6 = b[6] : b7 = b[7] : b8 = b[8] : b9 = b[9]
    t0 = 0& : t1 = 0& : t2 = 0& : t3 = 0& : t4 = 0& : t5 = 0& : t6 = 0& : t7 = 0& : t8 = 0& : t9 = 0&
    for each x in a
        t0 = t0 + x * b0 : u = ((t0 AND 67108863&) * 33602639&) AND 67108863&
        t0 = t1 + x * b1 + u * 41070783& + ((t0 + u * 6497617&) \ 67108864&)
        t1 = t2 + x * b2 + u * 32001851&
        t2 = t3 + x * b3 + u * 45522014&
        t3 = t4 + x * b4 + u * 62711546&
        t4 = t5 + x * b5 + u * 67108863&
        t5 = t6 + x * b6 + u * 67108863&
        t6 = t7 + x * b7 + u * 1023&
        t7 = t8 + x * b8 + u * 67043328&
        t8 = t9 + x * b9 + u * 4194303&
        t9 = 0&
    end for
    t1 = t1 + (t0 \ 67108864&) : t0 = t0 AND 67108863&
    t2 = t2 + (t1 \ 67108864&) : t1 = t1 AND 67108863&
    t3 = t3 + (t2 \ 67108864&) : t2 = t2 AND 67108863&
    t4 = t4 + (t3 \ 67108864&) : t3 = t3 AND 67108863&
    t5 = t5 + (t4 \ 67108864&) : t4 = t4 AND 67108863&
    t6 = t6 + (t5 \ 67108864&) : t5 = t5 AND 67108863&
    t7 = t7 + (t6 \ 67108864&) : t6 = t6 AND 67108863&
    t8 = t8 + (t7 \ 67108864&) : t7 = t7 AND 67108863&
    t9 = t9 + (t8 \ 67108864&) : t8 = t8 AND 67108863&
    return [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9]
end function

function ST_LimbsAre(a as object, b as object) as boolean
    for i = 0 to 9
        if a[i] <> b[i] then return false
    end for
    return true
end function

' Zero modulo p, for a result of Mul, Sqr or Sub (0 or p itself).
function ST_FpIsZero(a as object) as boolean
    if a[0] <> 0& and a[0] <> 67108863& then return false
    return ST_LimbsAre(a, [0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&]) or ST_LimbsAre(a, ST_P256P())
end function

function ST_LimbsLess(a as object, b as object) as boolean
    for i = 9 to 0 step -1
        if a[i] <> b[i] then return a[i] < b[i]
    end for
    return false
end function

function ST_P256P() as object
    return [67108863&, 67108863&, 67108863&, 262143&, 0&, 0&, 0&, 1024&, 67043328&, 4194303&]
end function

function ST_P256N() as object
    return [6497617&, 41070783&, 32001851&, 45522014&, 62711546&, 67108863&, 67108863&, 1023&, 67043328&, 4194303&]
end function

' 32 bytes of `ba` from `start`, most significant first.
function ST_Limbs(ba as object, start as integer) as object
    out = []
    acc = 0&
    unit = 1&                       ' 2^(bits waiting in acc); the simulator refuses a shift past 31
    for i = 31 to 0 step -1
        b& = ba[start + i]
        acc = acc + b& * unit
        unit = unit * 256&
        if unit >= 67108864& then
            out.Push(acc AND 67108863&)
            acc = acc \ 67108864&
            unit = unit \ 67108864&
        end if
    end for
    out.Push(acc)
    return out
end function

function ST_PowMod(a as object, exponent as string, forN as boolean) as object
    if forN then one = [30255856&, 13956110&, 24841286&, 9845272&, 3248213&, 1&, 0&, 67092480&, 1048575&, 0&] else one = [16&, 0&, 0&, 62914560&, 67108863&, 67108863&, 67108863&, 67092479&, 1048575&, 0&]
    t = [one, a]
    for i = 2 to 15
        if forN then t.Push(ST_FnMul(t[i - 1], a)) else t.Push(ST_FpMul(t[i - 1], a))
    end for
    r = one
    for i = 1 to 64
        d = Asc(Mid(exponent, i, 1)) - 48
        if d > 9 then d = d - 39
        if forN then
            r = ST_FnMul(r, r) : r = ST_FnMul(r, r) : r = ST_FnMul(r, r) : r = ST_FnMul(r, r)
            if d > 0 then r = ST_FnMul(r, t[d])
        else
            r = ST_FpSqr(ST_FpSqr(ST_FpSqr(ST_FpSqr(r))))
            if d > 0 then r = ST_FpMul(r, t[d])
        end if
    end for
    return r
end function

' ---------------------------------------------------------------- points: [X, Y, Z] (Jacobian), invalid = none

function ST_EcDouble(p as dynamic) as dynamic
    if p = invalid then return invalid
    d = ST_FpSqr(p[2])
    g = ST_FpSqr(p[1])
    b = ST_FpMul(p[0], g)
    a = ST_FpMul(ST_FpTimes(ST_FpSub(p[0], d), 3&), ST_FpAdd(p[0], d))
    x = ST_FpSub(ST_FpSqr(a), ST_FpTimes(b, 8&))
    z = ST_FpSub(ST_FpSqr(ST_FpAdd(p[1], p[2])), ST_FpAdd(g, d))
    return [x, ST_FpSub(ST_FpMul(a, ST_FpSub(ST_FpTimes(b, 4&), x)), ST_FpTimes(ST_FpSqr(g), 8&)), z]
end function

' p + (q[0], q[1]), a point with Z = 1.
function ST_EcAdd(p as dynamic, q as object) as dynamic
    if p = invalid then return [q[0], q[1], [16&, 0&, 0&, 62914560&, 67108863&, 67108863&, 67108863&, 67092479&, 1048575&, 0&]]
    zz = ST_FpSqr(p[2])
    h = ST_FpSub(ST_FpMul(q[0], zz), p[0])
    r = ST_FpSub(ST_FpMul(q[1], ST_FpMul(p[2], zz)), p[1])
    if ST_FpIsZero(h) then
        if ST_FpIsZero(r) then return ST_EcDouble(p)
        return invalid
    end if
    hh = ST_FpSqr(h)
    hhh = ST_FpMul(h, hh)
    v = ST_FpMul(p[0], hh)
    x = ST_FpSub(ST_FpSqr(r), ST_FpAdd(hhh, ST_FpAdd(v, v)))
    return [x, ST_FpSub(ST_FpMul(r, ST_FpSub(v, x)), ST_FpMul(p[1], hhh)), ST_FpMul(p[2], h)]
end function

function ST_EcAffine(p as object) as object
    zi = ST_PowMod(p[2], "ffffffff00000001000000000000000000000000fffffffffffffffffffffffd", false)
    z2 = ST_FpSqr(zi)
    return [ST_FpMul(p[0], z2), ST_FpMul(p[1], ST_FpMul(zi, z2))]
end function

' A key's table: every sum of P, 2^64 P, 2^128 P and 2^192 P. Made once per key; each check is then 64 steps, not 256.
function ST_EcTable(p as object) as object
    base = [p]
    for i = 1 to 3
        j = [p[0], p[1], [16&, 0&, 0&, 62914560&, 67108863&, 67108863&, 67108863&, 67092479&, 1048575&, 0&]]
        for k = 1 to 64
            j = ST_EcDouble(j)
        end for
        p = ST_EcAffine(j)
        base.Push(p)
    end for
    t = [invalid]
    for i = 1 to 15
        q = invalid
        last = invalid
        n = 0
        for j = 0 to 3
            if (i AND (1 << j)) <> 0 then
                q = ST_EcAdd(q, base[j])
                n = n + 1
                last = base[j]
            end if
        end for
        if n = 1 then
            t.Push(last)
        else if q = invalid then
            t.Push(invalid)
        else
            t.Push(ST_EcAffine(q))
        end if
    end for
    return t
end function

' The same table for the curve's own point G.
function ST_EcTableG() as object
    t = [invalid]
    r2 = [768&, 0&, 66060288&, 67108863&, 67108859&, 67108799&, 67108863&, 66584575&, 16777215&, 1&]
    for each s in [
        "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
        "0fa822bc2811aaa58492592e326e25de29493baaad651f7e90e75cb48e14db63bff44ae8f5dba80d6f4ad4bcb3df188b34b1a65050fe82f5e41124545f462ee7",
        "300a4bbc89d6726fb257c0de95e02789e96c98fd0d35f1fa93391ce2097992af72aac7e0d09b46447f1ddb25ff1e3c6f5bb1eeada9d806a5aa54a291c08127a0",
        "447d739beedb5e67fb982fd588c6766efc35ff7dc297eac357c84fc9d789bd852d4825ab834131eee12e9d953a4aaff73d349b95a7fae5000c7e33c972e25b32",
        "ef9519328a9c72ffddc6068bb91dfc60ef7fbd2b1a0a11b713949c932a1d367f611e9fc37dbb2c9bc1ee9807022c219c23183b0895ca1740196035a77376d8a8",
        "550663797b51f5d87dea6482e11238bf2936df5ec6c9bc36cae2b1920b57f4bc157164848aecb8510afa40018d9d50e59fb3d576dbdefbe144ffe216348a964c",
        "eb5d7745b21141eaa2e8f483f43e43917ccd84e70d715f26e48ecafffc5cde01eafd72ebdbecc17b0990e6a158006cee85f22cfe2844b645cac917e2731a3479",
        "a6d39677a78492762736ff8344315fc596439591a3c6b94a6cf20ffb313728be674f84749b0b881666b8babd2d27ecdf824a920c2284059bf2bab833c357f5f4",
        "4e769e7672c9ddad31855f7db8c7fedb74e02f080203a56b2df48c04677c8a3e42b99082de8306631ec0057206947281fb9ae16f3b9122a5a4c36165b824bbb0",
        "78878ef61c6ce04d7fdc1ca008a1c478d1f89e799c0ce1316ef95150dda868b9b6cb3f5d7b72c321de53142c12309def6ace570ebde08d4f9c62b9121fe0d976",
        "0c88bc4d716b1287595c5220812ffcae5b82dd5bd54fb4967f991ed2c31a3573dd5ddea3f3901dc618d1b5b39c04e6aa7c8181f4df2564f33a57bf635f48aca8",
        "68f344af6b317466efe0a423083e49f343a0a28c42ba792fe96a79fb3e72ad0c31b9c405f8540a20604ed93c24d67ff3668bfc2271f5c626cdfe17db3fb24d4a",
        "4052bf4b6f461db9663c62c3edbad7a00d1a10144ec39c28d36b4789a2582e7ffecf4d5190b0fc61862be6bd71d70cc8e724f33999bfcc5b235a27c3188d25eb",
        "1eddbae2c802e41a123202a8f62bff7aafdf5cc08526a7a474346c10a1d4cfac43104d86560ebcfc0c45f45273db33a036e06b7e4c7019178fa0af2dd603f844",
        "b48e26b484f7a21c0a4a46fb6aaf363a66b0de3225c4744b9615b5110d1d78e5fac015404d4d3dab64131bcdfed6f668c004e4048b7b0f9806ebb0f621a01b2d"
    ]
        ba = CreateObject("roByteArray")
        ba.FromHexString(s)
        t.Push([ST_FpMul(ST_Limbs(ba, 0), r2), ST_FpMul(ST_Limbs(ba, 32), r2)])
    end for
    return t
end function

function ST_EcColumn(k as object, i as integer) as integer
    n = 0
    for j = 0 to 3
        b = i + 64 * j
        if ((k[b \ 26] >> (b MOD 26)) AND 1&) = 1& then n = n + (1 << j)
    end for
    return n
end function

' ---------------------------------------------------------------- keys and signatures

' A public key (base64 DER, as in trustkeys.brs), ready for checking. invalid = not a P-256 key.
function ST_EcKey(b64 as string) as dynamic
    der = CreateObject("roByteArray")
    if Len(b64) <> 124 then return invalid
    der.FromBase64String(b64)
    if der.Count() <> 91 or LCase(Left(der.ToHexString(), 54)) <> "3059301306072a8648ce3d020106082a8648ce3d03010703420004" then return invalid
    x = ST_Limbs(der, 27)
    y = ST_Limbs(der, 59)
    p = ST_P256P()
    if not ST_LimbsLess(x, p) or not ST_LimbsLess(y, p) then return invalid
    r2 = [768&, 0&, 66060288&, 67108863&, 67108859&, 67108799&, 67108863&, 66584575&, 16777215&, 1&]
    x = ST_FpMul(x, r2)
    y = ST_FpMul(y, r2)
    ' y^2 = x^3 - 3x + b
    right = ST_FpSub(ST_FpAdd(ST_FpMul(ST_FpSqr(x), x), [4972029&, 58558631&, 9492636&, 53092620&, 47120476&, 8698714&, 35695607&, 34407784&, 31279220&, 3194904&]), ST_FpTimes(x, 3&))
    if not ST_FpIsZero(ST_FpSub(ST_FpSqr(y), right)) then return invalid
    d = CreateObject("roEVPDigest")
    d.Setup("sha256")
    return { id: Left(LCase(d.Process(der)), 16), point: [x, y], table: invalid }
end function

' Is `sig` (base64, r||s) this key's signature over exactly these bytes? `g` is ST_EcTableG(), kept by the caller.
function ST_EcVerify(key as object, g as object, msg as object, sig as string) as boolean
    s64 = CreateObject("roByteArray")
    if Len(sig) <> 88 then return false
    s64.FromBase64String(sig)
    if s64.Count() <> 64 then return false
    r = ST_Limbs(s64, 0)
    s = ST_Limbs(s64, 32)
    zero = [0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&, 0&]
    n = ST_P256N()
    if ST_LimbsAre(r, zero) or ST_LimbsAre(s, zero) or not ST_LimbsLess(r, n) or not ST_LimbsLess(s, n) then return false
    d = CreateObject("roEVPDigest")
    d.Setup("sha256")
    e = CreateObject("roByteArray")
    e.FromHexString(d.Process(msg))
    if e.Count() <> 32 then return false
    w = ST_PowMod(ST_FnMul(s, [40747962&, 24314746&, 64528516&, 6596633&, 22376891&, 50009688&, 52662966&, 8325398&, 22665558&, 3689317&]), "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc63254f", true)
    u1 = ST_ModN(ST_FnMul(ST_Limbs(e, 0), w))
    u2 = ST_ModN(ST_FnMul(r, w))
    if key.table = invalid then key.table = ST_EcTable(key.point)
    p = invalid
    for i = 63 to 0 step -1
        p = ST_EcDouble(p)
        a = ST_EcColumn(u1, i)
        if a > 0 then p = ST_EcAdd(p, g[a])
        a = ST_EcColumn(u2, i)
        if a > 0 and key.table[a] <> invalid then p = ST_EcAdd(p, key.table[a])
    end for
    if p = invalid then return false
    zz = ST_FpMul(ST_FpSqr(p[2]), [768&, 0&, 66060288&, 67108863&, 67108859&, 67108799&, 67108863&, 66584575&, 16777215&, 1&])       ' so that the product with a plain number comes out in Montgomery form
    if ST_FpIsZero(ST_FpSub(ST_FpMul(r, zz), p[0])) then return true
    ' x may have wrapped once around n
    wrapped = ST_Carry(ST_FpAdd(r, n))
    return ST_LimbsLess(wrapped, ST_P256P()) and ST_FpIsZero(ST_FpSub(ST_FpMul(wrapped, zz), p[0]))
end function

function ST_Carry(a as object) as object
    for i = 0 to 8
        a[i + 1] = a[i + 1] + (a[i] \ 67108864&)
        a[i] = a[i] AND 67108863&
    end for
    return a
end function

' A result of ST_FnMul (< 2n), brought below n.
function ST_ModN(a as object) as object
    n = ST_P256N()
    if ST_LimbsLess(a, n) then return a
    borrow = 0&
    out = []
    for i = 0 to 9
        d = a[i] + 67108864& - n[i] - borrow
        out.Push(d AND 67108863&)
        borrow = 1& - (d \ 67108864&)
    end for
    return out
end function

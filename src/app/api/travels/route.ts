import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/api-key'
import { prisma } from '@/lib/prisma'
import { uniqueSlug, slugify, randomSlugSuffix, isValidCurrency, isValidDate, isValidExpensePermission } from '@/lib/utils'
import { isSingleUserMode, SINGLE_USER_ID, SINGLE_USER_NAME } from '@/lib/single-user'
import { Prisma } from '@prisma/client'

export async function GET(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const memberships = await prisma.travelMember.findMany({
    where: { userId: user.id },
    include: { travel: { include: { members: true } } },
    orderBy: { travel: { updatedAt: 'desc' } },
  })

  return NextResponse.json({
    travels: memberships.map(m => ({
      ...m.travel,
      members: m.travel.members.map(mem => ({
        id: mem.id,
        name: mem.name,
        isAdmin: mem.isAdmin,
      })),
      memberCount: m.travel.members.length,
    })),
  })
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await req.json()
    const { name, mainCurrency, currencies, startDate, endDate, expensePermission, allowMemberCreate, members } = body

    if (!name?.trim()) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    }

    if (mainCurrency !== undefined && (typeof mainCurrency !== 'string' || !isValidCurrency(mainCurrency.toUpperCase()))) {
      return NextResponse.json({ error: 'Invalid currency' }, { status: 400 })
    }
    if (currencies !== undefined) {
      if (
        !Array.isArray(currencies) ||
        currencies.some((c: unknown) => typeof c !== 'string' || !isValidCurrency(c.toUpperCase()))
      ) {
        return NextResponse.json({ error: 'Invalid currencies' }, { status: 400 })
      }
      if (currencies.length > 10) {
        return NextResponse.json({ error: 'Maximum 10 additional currencies' }, { status: 400 })
      }
    }
    if (startDate != null && startDate !== '' && (typeof startDate !== 'string' || !isValidDate(startDate))) {
      return NextResponse.json({ error: 'Invalid start date' }, { status: 400 })
    }
    if (endDate != null && endDate !== '' && (typeof endDate !== 'string' || !isValidDate(endDate))) {
      return NextResponse.json({ error: 'Invalid end date' }, { status: 400 })
    }
    if (expensePermission !== undefined && !isValidExpensePermission(expensePermission)) {
      return NextResponse.json({ error: 'expensePermission must be 1-4' }, { status: 400 })
    }

    const currentUserId = user.id

    // Concurrent same-name creates race on the unique prefix: check-then-create
    // is a TOCTOU window. Retry on the unique-constraint error (P2002). The
    // first attempt uses the sequential slug; retries use a random suffix so
    // concurrent contenders don't all compute the same next slug and burn
    // retries colliding with each other.
    let travel: Awaited<ReturnType<typeof prisma.travel.create>> | null = null
    for (let attempt = 0; attempt < 5 && !travel; attempt++) {
      const prefix = attempt === 0
        ? await uniqueSlug(name, async (slug) => {
            const existing = await prisma.travel.findUnique({ where: { prefix: slug } })
            return !!existing
          })
        : `${slugify(name) || 'travel'}-${randomSlugSuffix()}`
      try {
        const mainCur = (mainCurrency || 'USD').toUpperCase()
        travel = await prisma.travel.create({
          data: {
            name,
            prefix,
            mainCurrency: mainCur,
            currencies: JSON.stringify(Array.from(new Set(
              (currencies || [])
                .map((c: string) => c.toUpperCase())
                .filter((c: string) => c !== mainCur)
            ))),
            startDate: startDate || null,
            endDate: endDate || null,
            expensePermission: expensePermission || 1,
            allowMemberCreate: allowMemberCreate === true,
            members: {
              create: isSingleUserMode()
                ? [{ userId: SINGLE_USER_ID, name: SINGLE_USER_NAME, isAdmin: true }]
                : members?.length
                  ? members.map((m: { name?: string; isAdmin?: boolean }, i: number) => ({
                      // Slot 0 is always the caller; the creator must stay admin
                      // or permission 1 (admin-only) locks everyone out of the trip.
                      userId: i === 0 ? currentUserId : null,
                      name: m.name || 'Member',
                      isAdmin: i === 0 ? true : m.isAdmin || false,
                    }))
                  : [{
                      userId: currentUserId,
                      name: user.name || 'Admin',
                      isAdmin: true,
                    }],
            },
          },
          include: { members: true },
        })
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue
        throw e
      }
    }
    if (!travel) {
      return NextResponse.json({ error: 'Failed to create travel' }, { status: 500 })
    }

    return NextResponse.json({ travel }, { status: 201 })
  } catch (error) {
    console.error('Create travel error:', error)
    return NextResponse.json({ error: 'Failed to create travel' }, { status: 500 })
  }
}

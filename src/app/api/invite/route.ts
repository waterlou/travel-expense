import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/api-key'
import { isSingleUserMode } from '@/lib/single-user'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@prisma/client'

class InviteUseError extends Error {}

async function consumeInvite(tx: Prisma.TransactionClient, invite: { id: string; multiUse: boolean }) {
  const used = await tx.invitation.updateMany({
    where: {
      id: invite.id,
      active: true,
      expiresAt: { gt: new Date() },
      ...(invite.multiUse ? {} : { usageCount: 0 }),
    },
    data: {
      usageCount: { increment: 1 },
      ...(invite.multiUse ? {} : { active: false }),
    },
  })
  if (used.count !== 1) {
    throw new InviteUseError(
      invite.multiUse
        ? 'This invitation is no longer active or has expired'
        : 'Code already used or no longer active'
    )
  }
}

export async function POST(req: NextRequest) {
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (isSingleUserMode()) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  try {
    const body = await req.json()
    const { code, memberId, newMember } = body

    if (typeof code !== 'string' || !code.trim()) return NextResponse.json({ error: 'Code required' }, { status: 400 })

    const invite = await prisma.invitation.findUnique({
      where: { code: code.toUpperCase() },
      include: { travel: true },
    })

    if (!invite) return NextResponse.json({ error: 'Invalid invitation code' }, { status: 404 })
    if (!invite.active) return NextResponse.json({ error: 'This invitation has been deactivated by the travel admin' }, { status: 400 })
    if (invite.expiresAt < new Date()) return NextResponse.json({ error: 'Code expired' }, { status: 400 })
    if (!invite.multiUse && invite.usageCount >= 1) return NextResponse.json({ error: 'Code already used' }, { status: 400 })

    const currentUserId = user.id

    // Check if user is already a member
    const existingMember = await prisma.travelMember.findFirst({
      where: { travelId: invite.travelId, userId: currentUserId },
    })
    if (existingMember) return NextResponse.json({ error: 'Already a member' }, { status: 400 })

    // Step 1: show unclaimed members + allowNew
    if (!memberId && !newMember) {
      const unclaimedMembers = await prisma.travelMember.findMany({
        where: { travelId: invite.travelId, userId: null },
        orderBy: { id: 'asc' },
      })
      return NextResponse.json({
        step: 'choose-member',
        travelName: invite.travel.name,
        prefix: invite.travel.prefix,
        members: unclaimedMembers.map(m => ({ id: m.id, name: m.name })),
        allowNew: invite.travel.allowMemberCreate,
      })
    }

    // Step 2: create new member
    if (newMember) {
      if (!invite.travel.allowMemberCreate) {
        return NextResponse.json({ error: 'Creating new members is not allowed for this travel' }, { status: 403 })
      }
      await prisma.$transaction(async (tx) => {
        await consumeInvite(tx, invite)
        await tx.travelMember.create({
          data: { travelId: invite.travelId, userId: currentUserId, name: user.name || 'Member', isAdmin: false },
        })
      })
      return NextResponse.json({ prefix: invite.travel.prefix, travelName: invite.travel.name })
    }

    // Step 3: claim specific member
    if (typeof memberId !== 'string' || !memberId) return NextResponse.json({ error: 'Member required' }, { status: 400 })

    const target = await prisma.travelMember.findFirst({
      where: { id: memberId, travelId: invite.travelId, userId: null },
    })
    if (!target) return NextResponse.json({ error: 'That member slot is no longer available.' }, { status: 400 })

    await prisma.$transaction(async (tx) => {
      const claimed = await tx.travelMember.updateMany({
        where: { id: target.id, travelId: invite.travelId, userId: null },
        data: { userId: currentUserId },
      })
      if (claimed.count !== 1) throw new InviteUseError('That member slot is no longer available.')
      await consumeInvite(tx, invite)
    })

    return NextResponse.json({ prefix: invite.travel.prefix, travelName: invite.travel.name })
  } catch (error) {
    if (error instanceof InviteUseError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    const errorCode = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    if (errorCode === 'P2002') {
      return NextResponse.json({ error: 'Already a member' }, { status: 400 })
    }
    console.error('Join error:', error)
    return NextResponse.json({ error: 'Failed to join' }, { status: 500 })
  }
}

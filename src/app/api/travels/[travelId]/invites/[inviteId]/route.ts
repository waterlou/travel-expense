import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/api-key'
import { isSingleUserMode } from '@/lib/single-user'
import { prisma } from '@/lib/prisma'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ travelId: string; inviteId: string }> }) {
  const { travelId, inviteId } = await params
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (isSingleUserMode()) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const travel = await prisma.travel.findFirst({
    where: { OR: [{ id: travelId }, { prefix: travelId }] },
    include: { members: true },
  })
  if (!travel) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const member = travel.members.find(m => m.userId === user.id)
  if (!member?.isAdmin) return NextResponse.json({ error: 'Not authorized' }, { status: 403 })

  const body = await req.json()
  if (typeof body.active !== 'boolean') {
    return NextResponse.json({ error: 'active must be a boolean' }, { status: 400 })
  }
  const invite = await prisma.invitation.findFirst({
    where: { id: inviteId, travelId: travel.id },
  })
  if (!invite) return NextResponse.json({ error: 'Invite not found' }, { status: 404 })

  const updated = await prisma.invitation.update({
    where: { id: invite.id },
    data: { active: body.active },
  })

  return NextResponse.json({ invite: updated })
}

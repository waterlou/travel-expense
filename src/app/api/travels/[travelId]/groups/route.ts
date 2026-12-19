import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/api-key'
import { isSingleUserMode } from '@/lib/single-user'
import { prisma } from '@/lib/prisma'

export async function GET(req: NextRequest, { params }: { params: Promise<{ travelId: string }> }) {
  const { travelId } = await params
  const { user } = await getRequestUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (isSingleUserMode()) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const travel = await prisma.travel.findFirst({
    where: { OR: [{ id: travelId }, { prefix: travelId }] },
    include: { memberGroups: { include: { members: true } }, members: true },
  })
  if (!travel) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!travel.members.some(m => m.userId === user.id)) {
    return NextResponse.json({ error: 'Not a member' }, { status: 403 })
  }

  return NextResponse.json({ groups: travel.memberGroups, members: travel.members })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ travelId: string }> }) {
  const { travelId } = await params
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

  try {
    const body = await req.json()
    const { name, memberIds } = body
    if (!name?.trim()) return NextResponse.json({ error: 'Group name required' }, { status: 400 })

    const group = await prisma.$transaction(async (tx) => {
      const created = await tx.memberGroup.create({
        data: { travelId: travel.id, name },
      })

      if (memberIds?.length) {
        await tx.travelMember.updateMany({
          where: { id: { in: memberIds }, travelId: travel.id },
          data: { groupId: created.id },
        })
      }

      return tx.memberGroup.findUnique({
        where: { id: created.id },
        include: { members: true },
      })
    })

    return NextResponse.json({ group }, { status: 201 })
  } catch (error) {
    console.error('Create group error:', error)
    return NextResponse.json({ error: 'Failed to create group' }, { status: 500 })
  }
}

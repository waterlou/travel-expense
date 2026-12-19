import { NextRequest, NextResponse } from 'next/server'
import { getRequestUser } from '@/lib/api-key'
import { isSingleUserMode } from '@/lib/single-user'
import { prisma } from '@/lib/prisma'

export async function PUT(req: NextRequest, { params }: { params: Promise<{ travelId: string; gid: string }> }) {
  const { travelId, gid } = await params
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

  const group = await prisma.memberGroup.findFirst({
    where: { id: gid, travelId: travel.id },
  })
  if (!group) return NextResponse.json({ error: 'Group not found' }, { status: 404 })

  try {
    const body = await req.json()
    const { name, memberIds } = body

    const updated = await prisma.$transaction(async (tx) => {
      await tx.travelMember.updateMany({
        where: { groupId: group.id, travelId: travel.id },
        data: { groupId: null },
      })

      await tx.memberGroup.update({
        where: { id: group.id },
        data: { name: name || undefined },
      })

      if (memberIds?.length) {
        await tx.travelMember.updateMany({
          where: { id: { in: memberIds }, travelId: travel.id },
          data: { groupId: group.id },
        })
      }

      return tx.memberGroup.findUnique({
        where: { id: group.id },
        include: { members: true },
      })
    })

    return NextResponse.json({ group: updated })
  } catch (error) {
    console.error('Update group error:', error)
    return NextResponse.json({ error: 'Failed to update group' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ travelId: string; gid: string }> }) {
  const { travelId, gid } = await params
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

  const group = await prisma.memberGroup.findFirst({
    where: { id: gid, travelId: travel.id },
  })
  if (!group) return NextResponse.json({ error: 'Group not found' }, { status: 404 })

  await prisma.$transaction(async (tx) => {
    await tx.travelMember.updateMany({
      where: { groupId: group.id, travelId: travel.id },
      data: { groupId: null },
    })
    await tx.memberGroup.delete({ where: { id: group.id } })
  })

  return NextResponse.json({ success: true })
}

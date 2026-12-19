'use client'
import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'

import {
  Container, Typography, Box, Card, CardContent, TextField,
  Button, Grid, FormControl, InputLabel, Select, MenuItem,
  FormControlLabel, Switch, IconButton, Dialog,
  DialogTitle, DialogContent, DialogActions, CircularProgress, Alert,
  Chip,
} from '@mui/material'
import { ArrowBack, Calculate, Add } from '@mui/icons-material'
import { useT } from '@/lib/i18n/LanguageContext'
import { appUrl } from '@/lib/utils'
import ImageLightbox from '@/components/ImageLightbox'
import { isSingleUserMode } from '@/lib/single-user'

export default function EditExpensePage() {
  const params = useParams()
  const router = useRouter()
  const { data: session } = useSession()
  const { t } = useT()
  const singleUser = isSingleUserMode()
  const prefix = params?.prefix as string
  const expenseId = params?.id as string
  const [travel, setTravel] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [calcOpen, setCalcOpen] = useState(false)
  const [calcValue, setCalcValue] = useState('')

  const [form, setForm] = useState({
    date: '',
    description: '',
    amount: '',
    currency: 'USD',
    paidById: '',
    splitType: 'equal',
    confirmed: true,
  })
  const [splits, setSplits] = useState<Record<string, string>>({})
  const [extraPayers, setExtraPayers] = useState<{ memberId: string; amount: string }[]>([])
  const [splitMemberIds, setSplitMemberIds] = useState<string[]>([])
  const [existingImage, setExistingImage] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [lightboxSrc, setLightboxSrc] = useState('')

  useEffect(() => {
    Promise.all([
      fetch(appUrl(`/api/travels/${prefix}`)).then(r => r.json()),
      fetch(appUrl(`/api/travels/${prefix}/expenses/${expenseId}`)).then(r => r.json()),
    ]).then(([tData, eData]) => {
      if (tData.travel) {
        setTravel(tData.travel)
        setSplitMemberIds(tData.travel.members?.map((m: any) => m.id) || [])
      }
      if (eData.expense) {
        const exp = eData.expense
        setForm({
          date: exp.date,
          description: exp.description || '',
          amount: String(exp.amount),
          currency: exp.currency,
          paidById: exp.paidById,
          splitType: exp.splitType,
          confirmed: exp.confirmed,
        })
        if (exp.splits?.length) {
          setSplitMemberIds(exp.splits.map((sp: { memberId: string }) => sp.memberId))
        }
        if (exp.splitType === 'manual' && exp.splits) {
          const s: Record<string, string> = {}
          exp.splits.forEach((sp: any) => {
            if (sp.amount !== null) s[sp.memberId] = String(sp.amount)
          })
          setSplits(s)
        }
        if (exp.imageUrl) setExistingImage(exp.imageUrl)
        const parsed = (() => {
          try { return JSON.parse(exp.extraPayers || '[]') }
          catch { return [] }
        })()
        if (parsed.length > 0) {
          setExtraPayers(parsed.map((p: any) => ({ memberId: p.memberId, amount: String(p.amount) })))
        }
      }
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [prefix, expenseId])

  const currencies = travel
    ? [travel.mainCurrency, ...(JSON.parse(travel.currencies || '[]'))]
    : ['USD']

  const members = travel?.members || []

  function handleCalcResult(val: string) {
    setForm({ ...form, amount: val })
    setCalcOpen(false)
  }

  async function handleSubmit() {
    if (!form.amount || !form.paidById) {
      setError(t('error.required'))
      return
    }
    setSaving(true)
    setError('')

    try {
      let imageUrl = existingImage
      if (imageFile) {
        const imgData = new FormData()
        imgData.append('file', imageFile)
        const imgRes = await fetch(appUrl('/api/upload'), { method: 'POST', body: imgData })
        if (imgRes.ok) {
          const imgJson = await imgRes.json()
          imageUrl = imgJson.url
        }
      }

      const body = {
        ...form,
        amount: parseFloat(form.amount),
        extraPayers: extraPayers.filter(ep => ep.memberId).map(ep => ({
          memberId: ep.memberId,
          amount: parseFloat(ep.amount) || 0,
        })),
        splitMemberIds,
        splits: Object.entries(splits).reduce((acc: Record<string, number>, [k, v]) => {
          if (v && splitMemberIds.includes(k)) acc[k] = parseFloat(v)
          return acc
        }, {} as Record<string, number>),
        imageUrl,
      }

      const res = await fetch(appUrl(`/api/travels/${prefix}/expenses/${expenseId}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to update expense')
      router.push(`/${prefix}/expenses`)
    } catch (e: any) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Box textAlign="center" py={4}><CircularProgress /></Box>

  return (
    <Container maxWidth="md" sx={{ mt: 3, mb: 3 }}>
      <Box display="flex" alignItems="center" gap={1} mb={3}>
        <IconButton onClick={() => router.back()}><ArrowBack /></IconButton>
        <Typography variant="h5">{t('expense.editExpense')}</Typography>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Card>
        <CardContent>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField label={t('expense.date')} type="date" fullWidth value={form.date}
                onChange={e => setForm({ ...form, date: e.target.value })}
                InputLabelProps={{ shrink: true }} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <FormControl fullWidth>
                <InputLabel>{t('expense.currency')}</InputLabel>
                <Select value={form.currency} label={t('expense.currency')}
                  onChange={e => setForm({ ...form, currency: e.target.value })}>
                  {currencies.map((c: string) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid size={12}>
              <TextField label={t('expense.description')} fullWidth value={form.description}
                onChange={e => setForm({ ...form, description: e.target.value })} />
            </Grid>
            <Grid size={12}>
              <Box display="flex" gap={1} alignItems="flex-end">
                <TextField label={t('expense.amount')} type="number" fullWidth value={form.amount}
                  onChange={e => setForm({ ...form, amount: e.target.value })} />
                <IconButton color="primary" onClick={() => { setCalcValue(form.amount); setCalcOpen(true) }}>
                  <Calculate />
                </IconButton>
              </Box>
            </Grid>
            {!singleUser && (
              <Grid size={{ xs: 12, sm: 6 }}>
                <FormControl fullWidth>
                  <InputLabel>{t('expense.paidBy')}</InputLabel>
                  <Select value={form.paidById} label={t('expense.paidBy')}
                    onChange={e => setForm({ ...form, paidById: e.target.value })}>
                    {[...members].sort((a: any, b: any) => a.id.localeCompare(b.id)).map((m: any) => <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
            )}
            {!singleUser && (
              <Grid size={12}>
                {extraPayers.map((ep, i) => (
                  <Box key={i} display="flex" alignItems="center" gap={1} mb={1}>
                    <FormControl size="small" sx={{ minWidth: 140 }}>
                      <Select value={ep.memberId}
                        onChange={e => {
                          const updated = [...extraPayers]
                          updated[i] = { ...updated[i], memberId: e.target.value }
                          setExtraPayers(updated)
                        }}>
                        {members.filter((m: any) => m.id !== form.paidById).map((m: any) => (
                          <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <TextField size="small" type="number" label={t('expense.amount')} value={ep.amount}
                      onChange={e => {
                        const updated = [...extraPayers]
                        updated[i] = { ...updated[i], amount: e.target.value }
                        setExtraPayers(updated)
                      }} />
                    <IconButton size="small" onClick={() => setExtraPayers(extraPayers.filter((_, j) => j !== i))}>
                      <Typography color="error">×</Typography>
                    </IconButton>
                  </Box>
                ))}
                <Button size="small"
                  onClick={() => setExtraPayers([...extraPayers, { memberId: '', amount: '' }])}>
                  {t('expense.addCoPayer')}
                </Button>
                {extraPayers.some(ep => ep.memberId && ep.amount) && form.amount && (
                  <Typography variant="body2" sx={{ mt: 1, color: 'text.secondary' }}>
                    {t('expense.coPayersPay')} <strong>{extraPayers.reduce((s, ep) => s + (parseFloat(ep.amount) || 0), 0).toFixed(2)}</strong>,
                    <strong> {members.find((m: any) => m.id === form.paidById)?.name || 'selected'}</strong> {t('expense.mainPayerPays')}{' '}
                    <strong>{(parseFloat(form.amount) - extraPayers.reduce((s, ep) => s + (parseFloat(ep.amount) || 0), 0)).toFixed(2)}</strong>
                  </Typography>
                )}
              </Grid>
            )}
            {!singleUser && (
              <Grid size={12}>
                <Typography variant="body2" color="text.secondary" gutterBottom>
                  {t('expense.splitAmong')}
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                  {[...members].sort((a: any, b: any) => a.id.localeCompare(b.id)).map((m: any) => (
                    <Chip key={m.id} label={m.name} size="small"
                      variant={splitMemberIds.includes(m.id) ? 'filled' : 'outlined'}
                      color={splitMemberIds.includes(m.id) ? 'primary' : 'default'}
                      onClick={() => {
                        if (splitMemberIds.includes(m.id)) {
                          setSplitMemberIds(splitMemberIds.filter(id => id !== m.id))
                        } else {
                          setSplitMemberIds([...splitMemberIds, m.id])
                        }
                      }} />
                  ))}
                </Box>
              </Grid>
            )}
            {!singleUser && (
              <Grid size={{ xs: 12, sm: 6 }}>
                <FormControl fullWidth>
                  <InputLabel>{t('expense.splitType')}</InputLabel>
                  <Select value={form.splitType} label={t('expense.splitType')}
                    onChange={e => {
                      setForm({ ...form, splitType: e.target.value })
                      if (e.target.value === 'equal') setSplits({})
                    }}>
                    <MenuItem value="equal">{t('expense.splitEqually')}</MenuItem>
                    <MenuItem value="manual">{t('expense.manualSplit')}</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            )}
            {form.splitType === 'manual' && (
              <Grid size={12}>
                <Typography variant="body2" color="text.secondary" gutterBottom>
                  {t('expense.enterAmounts')}
                </Typography>
                {[...members].sort((a: any, b: any) => a.id.localeCompare(b.id)).filter((m: any) => splitMemberIds.includes(m.id)).map((m: any) => (
                  <Box key={m.id} display="flex" alignItems="center" gap={1} mb={1}>
                    <Typography sx={{ minWidth: 100 }}>{m.name}:</Typography>
                    <TextField size="small" type="number" value={splits[m.id] || ''}
                      onChange={e => setSplits({ ...splits, [m.id]: e.target.value })}
                      placeholder="Equal" />
                  </Box>
                ))}
              </Grid>
            )}
            <Grid size={12}>
              <FormControlLabel
                control={<Switch checked={form.confirmed}
                  onChange={e => setForm({ ...form, confirmed: e.target.checked })} />}
                label={form.confirmed ? t('expense.confirmed') : t('expense.unconfirmed')}
              />
            </Grid>
            <Grid size={12}>
              <Typography variant="body2" color="text.secondary" gutterBottom>
                {t('expense.receiptImage')}
              </Typography>
              <Box display="flex" alignItems="center" gap={2}>
                <Button variant="outlined" component="label">
                  {existingImage ? t('expense.changeFile') : t('expense.chooseFile')}
                  <input type="file" hidden accept="image/*"
                    onChange={e => {
                      const file = e.target.files?.[0]
                      if (file) {
                        setImageFile(file)
                        setImagePreview(URL.createObjectURL(file))
                      }
                    }} />
                </Button>
                {imagePreview && (
                  <Box>
                    <img src={imagePreview} alt="Preview" style={{ maxHeight: 80, borderRadius: 4 }} />
                    <IconButton size="small" onClick={() => { setImageFile(null); setImagePreview(null) }}>
                      ×
                    </IconButton>
                  </Box>
                )}
                {!imagePreview && existingImage && (
                  <Box
                    component="img"
                    src={appUrl(existingImage)}
                    alt="Current"
                    onClick={() => setLightboxSrc(appUrl(existingImage))}
                    sx={{ maxHeight: 150, borderRadius: 1, cursor: 'pointer', '&:hover': { opacity: 0.85 } }}
                  />
                )}
              </Box>
            </Grid>
          </Grid>

          <Box mt={3} display="flex" gap={1} justifyContent="flex-end">
            <Button onClick={() => router.back()}>{t('common.cancel')}</Button>
            <Button variant="contained" onClick={handleSubmit} disabled={saving}>
              {saving ? <CircularProgress size={20} /> : t('expense.updateExpense')}
            </Button>
          </Box>
        </CardContent>
      </Card>

      <ImageLightbox open={!!lightboxSrc} src={lightboxSrc} onClose={() => setLightboxSrc('')} />

      <CalculatorDialog open={calcOpen} value={calcValue}
        onResult={handleCalcResult} onClose={() => setCalcOpen(false)} />
    </Container>
  )
}

function CalculatorDialog({ open, value, onResult, onClose }: any) {
  const { t } = useT()
  const [display, setDisplay] = useState(value || '0')
  const [op, setOp] = useState<string | null>(null)
  const [prev, setPrev] = useState<number | null>(null)

  useEffect(() => {
    if (open) {
      setDisplay(value || '0')
      setOp(null)
      setPrev(null)
    }
  }, [open, value])

  function inputNum(n: string) {
    if (display === '0' && n !== '.') setDisplay(n)
    else setDisplay(display + n)
  }

  function handleOp(op: string) {
    setPrev(parseFloat(display))
    setDisplay('0')
    setOp(op)
  }

  function calculate() {
    const cur = parseFloat(display)
    let result = 0
    switch (op) {
      case '+': result = (prev || 0) + cur; break
      case '-': result = (prev || 0) - cur; break
      case '*': result = (prev || 0) * cur; break
      case '/': result = cur !== 0 ? (prev || 0) / cur : 0; break
      default: result = cur
    }
    setDisplay(result.toFixed(2))
    setOp(null)
    setPrev(null)
  }

  function clear() {
    setDisplay('0')
    setOp(null)
    setPrev(null)
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('expense.calculator')}</DialogTitle>
      <DialogContent>
        <TextField fullWidth value={display} sx={{ mb: 2, input: { textAlign: 'right', fontSize: 24 } }}
          InputProps={{ readOnly: true }} />
        <Grid container spacing={1}>
          {['7','8','9','/','4','5','6','*','1','2','3','-','0','.','=','+'].map((k, i) => (
            <Grid size={3} key={i}>
              {k === '=' ? (
                <Button variant="contained" fullWidth onClick={calculate} sx={{ py: 2, fontSize: 18 }}>
                  =
                </Button>
              ) : ['/','*','-','+'].includes(k) ? (
                <Button variant="outlined" color="secondary" fullWidth onClick={() => handleOp(k)}
                  sx={{ py: 2, fontSize: 18 }}>
                  {k}
                </Button>
              ) : (
                <Button variant="outlined" fullWidth onClick={() => inputNum(k)} sx={{ py: 2, fontSize: 18 }}>
                  {k}
                </Button>
              )}
            </Grid>
          ))}
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button onClick={clear}>{t('common.clear')}</Button>
        <Button onClick={() => onResult(display)}>{t('expense.useValue')}</Button>
      </DialogActions>
    </Dialog>
  )
}

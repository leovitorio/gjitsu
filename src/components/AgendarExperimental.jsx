import { useEffect, useMemo, useState } from 'react'
import { CalendarCheck, CalendarPlus, Check, Clock, MessageCircle, TriangleAlert } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { DIAS_SEMANA, EXPERIENCIAS, PUBLICO_TREINO_MAP, TIPO_TREINO_MAP } from '../lib/constants'
import { hora, linkWhatsapp, primeiroNome, somenteDigitos } from '../lib/format'
import { Alert, Button, Empty, Input, Loading, Modal, Segmented, Textarea } from './ui'

/*
 * Agendamento de aula experimental — o formulário público.
 *
 * O visitante escolhe, entre os horários que a ACADEMIA abriu para aula
 * experimental (horarios.aceita_experimental), o que combina com a rotina
 * dele; depois o dia, e deixa nome e telefone. O pedido vai para o banco por
 * agendar_aula_experimental, que valida tudo de novo — a tela só evita
 * oferecer o que seria recusado.
 *
 * Serve à vitrine e ao mapa: basta a unidade (filial_id, nomes e telefone).
 */

// a semana da academia começa na segunda
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0]
// o mesmo limite do banco: pedido para daqui a no máximo 30 dias
const JANELA_DIAS = 30

const doisDig = (n) => String(n).padStart(2, '0')

/*
 * yyyy-mm-dd pela data LOCAL. `toISOString()` converteria para UTC — e às 22h
 * no Brasil ela já devolveria o dia seguinte, agendando a pessoa na data
 * errada.
 */
const isoLocal = (d) => `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}`

/** Date → "Qua, 16/09" */
const rotuloData = (d) =>
  `${DIAS_SEMANA[d.getDay()].curto}, ${doisDig(d.getDate())}/${doisDig(d.getMonth() + 1)}`

/** As próximas datas de um treino dentro da janela — pulando o de hoje se já começou. */
function proximasDatas(t, quantas = 4) {
  const agora = new Date()
  const agoraHHMM = `${doisDig(agora.getHours())}:${doisDig(agora.getMinutes())}`
  const datas = []

  for (let i = 0; i <= JANELA_DIAS && datas.length < quantas; i++) {
    const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() + i)
    if (d.getDay() !== t.dia_semana) continue
    if (i === 0 && hora(t.hora_inicio) <= agoraHHMM) continue
    datas.push(d)
  }
  return datas
}

const FORM_VAZIO = { nome: '', telefone: '', email: '', experiencia: 'NUNCA', mensagem: '' }

export default function AgendarExperimental({ unidade: u, onClose }) {
  const [grade, setGrade] = useState(null)
  const [treino, setTreino] = useState(null)
  const [dia, setDia] = useState(null)
  const [form, setForm] = useState(FORM_VAZIO)
  const [aceito, setAceito] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [erro, setErro] = useState(null)
  const [feito, setFeito] = useState(null)

  useEffect(() => {
    let vivo = true
    supabase.rpc('vitrine_grade', { p_filial: u.filial_id }).then(({ data, error }) => {
      if (!vivo) return
      if (error) setErro(traduzErro(error))
      // só o que a academia abriu para experimental
      setGrade((data ?? []).filter((t) => t.aceita_experimental))
    })
    return () => { vivo = false }
  }, [u.filial_id])

  const porDia = useMemo(
    () =>
      ORDEM_DIAS
        .map((d) => ({ ...DIAS_SEMANA[d], treinos: (grade ?? []).filter((t) => t.dia_semana === d) }))
        .filter((d) => d.treinos.length),
    [grade],
  )

  const datas = useMemo(() => (treino ? proximasDatas(treino) : []), [treino])

  const digitos = somenteDigitos(form.telefone)
  const pronto = Boolean(treino && dia && form.nome.trim().length >= 2 && digitos.length >= 10 && aceito)
  const whatsUnidade = linkWhatsapp(u.telefone)

  function escolherTreino(t) {
    setTreino(t)
    // a data escolhida antes quase nunca cai no dia da semana do novo treino:
    // já deixa marcada a próxima, que é a escolha mais comum
    setDia(proximasDatas(t)[0] ?? null)
  }

  async function enviar() {
    if (!pronto) return
    setErro(null)
    setEnviando(true)

    const { data, error } = await supabase.rpc('agendar_aula_experimental', {
      p_horario: treino.horario_id,
      p_data: isoLocal(dia),
      p_nome: form.nome,
      p_telefone: form.telefone,
      p_email: form.email || null,
      p_experiencia: form.experiencia,
      p_mensagem: form.mensagem || null,
      p_consentimento: aceito,
    })

    setEnviando(false)
    if (error) return setErro(traduzErro(error))
    setFeito(data)
  }

  /* ----------------------------- enviado ------------------------------ */
  if (feito) {
    const tipo = TIPO_TREINO_MAP[feito.tipo]?.label ?? 'treino'
    const avisar = linkWhatsapp(
      u.telefone,
      `Olá! Acabei de pedir uma aula experimental de ${tipo} na unidade ${u.filial_nome} para ${rotuloData(dia)} às ${hora(feito.hora_inicio)}, pela vitrine do GJITSU. Meu nome é ${form.nome.trim()}.`,
    )

    return (
      <Modal
        open
        onClose={onClose}
        title="Pedido enviado"
        subtitle={`${u.academia_nome} · ${u.filial_nome}`}
        largura={480}
        footer={<Button variant="primary" onClick={onClose}>Fechar</Button>}
      >
        <div className="modal-body xp-feito">
          <span className="xp-feito-ico"><CalendarCheck size={26} /></span>
          <h3>Pronto, {primeiroNome(form.nome)}! Sua aula experimental foi pedida.</h3>

          <div className="xp-resumo">
            <b>{rotuloData(dia)} · {hora(feito.hora_inicio)}–{hora(feito.hora_fim)}</b>
            <span>{tipo} · {u.filial_nome}</span>
          </div>

          <p className="small muted">
            A academia vai confirmar pelo telefone que você informou. No dia, chegue uns 10
            minutos antes.
          </p>

          {avisar && (
            <a className="btn btn-block" href={avisar} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={16} /> Avisar a unidade pelo WhatsApp
            </a>
          )}
        </div>
      </Modal>
    )
  }

  /* ---------------------------- formulário ---------------------------- */
  return (
    <Modal
      open
      onClose={onClose}
      title="Agendar aula experimental"
      subtitle={`${u.academia_nome} · ${u.filial_nome}`}
      largura={620}
      footer={
        grade && porDia.length > 0 ? (
          <>
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button variant="primary" icon={CalendarPlus} loading={enviando} disabled={!pronto} onClick={enviar}>
              Pedir aula experimental
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Fechar</Button>
        )
      }
    >
      <div className="modal-body">
        {grade === null ? (
          <Loading altura={140} texto="Carregando os horários…" />
        ) : porDia.length === 0 ? (
          <Empty
            icon={Clock}
            title="Nenhum horário aberto para aula experimental"
            action={
              whatsUnidade && (
                <a className="btn btn-primary" href={whatsUnidade} target="_blank" rel="noopener noreferrer">
                  <MessageCircle size={16} /> Falar com a unidade
                </a>
              )
            }
          >
            Esta unidade ainda não abriu horários para agendamento pela vitrine.
          </Empty>
        ) : (
          <>
            <section className="xp-secao">
              <span className="passo"><b>1</b> Escolha o horário que combina com a sua rotina</span>
              {porDia.map((d) => (
                <div className="xp-dia" key={d.valor}>
                  <span className="xp-dia-nome">{d.label}</span>
                  <div className="xp-opcoes">
                    {d.treinos.map((t) => {
                      const on = treino?.horario_id === t.horario_id
                      return (
                        <button
                          key={t.horario_id}
                          type="button"
                          className={`xp-opcao${on ? ' on' : ''}`}
                          aria-pressed={on}
                          onClick={() => escolherTreino(t)}
                        >
                          {on && <Check size={13} />}
                          <b>{hora(t.hora_inicio)}</b>
                          <span>
                            {TIPO_TREINO_MAP[t.tipo]?.label}
                            {t.publico !== 'MISTO' ? ` · ${PUBLICO_TREINO_MAP[t.publico]?.label}` : ''}
                            {t.faixa_etaria ? ` · ${t.faixa_etaria}` : ''}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </section>

            {treino && (
              <section className="xp-secao">
                <span className="passo"><b>2</b> Escolha o dia</span>
                {datas.length === 0 ? (
                  <span className="small dim">Este treino não tem datas nos próximos {JANELA_DIAS} dias.</span>
                ) : (
                  <div className="xp-opcoes">
                    {datas.map((d) => {
                      const on = dia && isoLocal(d) === isoLocal(dia)
                      return (
                        <button
                          key={isoLocal(d)}
                          type="button"
                          className={`xp-opcao${on ? ' on' : ''}`}
                          aria-pressed={on}
                          onClick={() => setDia(d)}
                        >
                          {on && <Check size={13} />}
                          {rotuloData(d)}
                        </button>
                      )
                    })}
                  </div>
                )}
              </section>
            )}

            <section className="xp-secao">
              <span className="passo"><b>{treino ? 3 : 2}</b> Seus dados</span>
              <div className="form-grid">
                <Input
                  label="Nome"
                  span2
                  autoComplete="name"
                  value={form.nome}
                  onChange={(e) => setForm({ ...form, nome: e.target.value })}
                />
                <Input
                  label="WhatsApp"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="(11) 99999-0000"
                  value={form.telefone}
                  onChange={(e) => setForm({ ...form, telefone: e.target.value })}
                />
                <Input
                  label="E-mail (opcional)"
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
                <div className="field span-2">
                  <label className="field-label">Experiência</label>
                  <Segmented
                    value={form.experiencia}
                    onChange={(v) => setForm({ ...form, experiencia: v })}
                    options={EXPERIENCIAS}
                  />
                </div>
                <Textarea
                  label="Mensagem (opcional)"
                  span2
                  rows={2}
                  maxLength={500}
                  placeholder="Alguma lesão, dúvida ou pedido para o professor?"
                  value={form.mensagem}
                  onChange={(e) => setForm({ ...form, mensagem: e.target.value })}
                />
              </div>
            </section>

            <label className="xp-consentimento">
              <input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} />
              <span>
                Autorizo a academia a entrar em contato comigo pelo telefone e pelo e-mail
                informados para tratar desta aula experimental.
              </span>
            </label>

            {erro && <Alert tom="error" icon={TriangleAlert}>{erro}</Alert>}
          </>
        )}
      </div>
    </Modal>
  )
}

// チームを作る(#212)
import { handleTeamSave } from '@/lib/server/coordinatorTeamRoute'

export async function POST(request: Request) {
  return handleTeamSave(request, null)
}

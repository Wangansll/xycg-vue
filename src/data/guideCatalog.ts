import guideFlowsData from '../../public/data/guide-flows.json'
import { parseGuideFlows } from '../lib/guideFlow'

// 办事流程页读取的就是这份结构化数据；入口与数量文案统一以它为准。
export const GUIDE_FLOW_TOTAL = parseGuideFlows(guideFlowsData).length

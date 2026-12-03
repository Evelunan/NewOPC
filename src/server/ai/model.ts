import { ChatOpenAI } from '@langchain/openai'
import type { ServerConfig } from '../config'

export function createModel(config: ServerConfig) {
  return new ChatOpenAI({
    model: config.modelName, apiKey: config.apiKey, configuration: { baseURL: config.baseUrl },
    useResponsesApi: false, maxRetries: 0, timeout: 60000,
  })
}

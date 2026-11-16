package router

import (
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/gin-gonic/gin"
)

func setPlaygroundAgentRouter(router *gin.Engine) {
	agent := router.Group("/pg/agent", controller.PlaygroundAgentLocalGuard, middleware.RootAuth(), controller.PlaygroundAgentSessionGuard)
	agent.OPTIONS("/*path", func(c *gin.Context) { c.Status(204) })
	agent.GET("/models", controller.PlaygroundAgentModels)
	agent.GET("/sessions", controller.PlaygroundAgentRead)
	agent.POST("/sessions", controller.PlaygroundAgentCreate)
	agent.GET("/extensions", controller.PlaygroundAgentExtensions)
	agent.GET("/sessions/:sessionID", controller.PlaygroundAgentRead)
	agent.PATCH("/sessions/:sessionID", controller.PlaygroundAgentRename)
	agent.DELETE("/sessions/:sessionID", controller.PlaygroundAgentDelete)
	agent.POST("/sessions/:sessionID/model", controller.PlaygroundAgentSwitchModel)
	agent.GET("/sessions/:sessionID/messages", controller.PlaygroundAgentRead)
	agent.POST("/sessions/:sessionID/messages", controller.PlaygroundAgentPrompt)
	agent.POST("/sessions/:sessionID/messages/:messageID", controller.PlaygroundAgentMessage)
	agent.POST("/sessions/:sessionID/undo", controller.PlaygroundAgentUndo)
	agent.POST("/sessions/:sessionID/resume", controller.PlaygroundAgentResume)
	agent.GET("/sessions/:sessionID/diff", controller.PlaygroundAgentRead)
	agent.GET("/sessions/:sessionID/permissions", controller.PlaygroundAgentRead)
	agent.POST("/sessions/:sessionID/permissions/:requestID", controller.PlaygroundAgentPermission)
	agent.POST("/sessions/:sessionID/stop", controller.PlaygroundAgentStop)
	agent.GET("/sessions/:sessionID/events", controller.PlaygroundAgentEvents)
}
